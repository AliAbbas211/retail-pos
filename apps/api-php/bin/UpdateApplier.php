<?php
declare(strict_types=1);

namespace PosUpdate;

final class UpdateException extends \RuntimeException
{
}

/**
 * Puts the files of an update zip in place. The zip is unpacked into `update/` (next to src/ and migrations/);
 * nothing live changes until every PHP file in it passes the syntax check. The files that are replaced are kept in a
 * backup folder so the update can be undone. Self-contained on purpose: it must work before the new code is in place.
 */
final class UpdateApplier
{
    private const FOLDERS = ['src', 'migrations', 'bin'];
    private const EXTENSIONS = ['php', 'sql'];
    private const NEVER = ['config.php', 'error.log'];

    public function __construct(
        private readonly string $root,
        private readonly string $staging,
        private readonly string $backups,
    ) {
    }

    /** True only for program files inside src/, migrations/ or bin/. Settings, logs, hidden files and ways out of the folder are refused. */
    public static function isAllowed(string $rel): bool
    {
        if ($rel === '' || str_contains($rel, '..') || str_contains($rel, '\\') || str_starts_with($rel, '/')) {
            return false;
        }
        $parts = explode('/', $rel);
        if (count($parts) < 2 || !in_array($parts[0], self::FOLDERS, true)) {
            return false;
        }
        foreach ($parts as $part) {
            if ($part === '' || $part[0] === '.') {
                return false;
            }
        }
        $name = end($parts);
        return !in_array($name, self::NEVER, true) && in_array(strtolower(pathinfo($name, PATHINFO_EXTENSION)), self::EXTENSIONS, true);
    }

    /** @return list<string> every staged file, as a path relative to the program folder, sorted */
    public function plan(): array
    {
        $found = [];
        if (is_dir($this->staging)) {
            $it = new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator($this->staging, \FilesystemIterator::SKIP_DOTS));
            foreach ($it as $file) {
                if ($file->isFile()) {
                    $found[] = str_replace('\\', '/', substr($file->getPathname(), strlen(rtrim($this->staging, '/')) + 1));
                }
            }
        }
        if ($found === []) {
            throw new UpdateException('Nothing to update: the folder "update" is empty or missing. Unzip the update zip inside pos-api first.');
        }
        foreach ($found as $rel) {
            if (!self::isAllowed($rel)) {
                throw new UpdateException("Not allowed in an update: $rel");
            }
        }
        sort($found);
        return $found;
    }

    public function hasMigrations(): bool
    {
        foreach ($this->plan() as $rel) {
            if (str_starts_with($rel, 'migrations/')) {
                return true;
            }
        }
        return false;
    }

    /**
     * @param callable(string): (string|null) $lint returns a message when the PHP file is broken, null when it is fine
     * @return array{applied: list<string>, backupDir: string, replaced: list<string>, created: list<string>}
     */
    public function apply(callable $lint): array
    {
        $plan = $this->plan();

        $problems = [];
        foreach ($plan as $rel) {
            if (str_ends_with($rel, '.php') && ($err = $lint($this->staging . '/' . $rel)) !== null) {
                $problems[] = "$rel: $err";
            }
        }
        if ($problems !== []) {
            throw new UpdateException("The update was NOT applied, nothing was changed. Problems:\n" . implode("\n", $problems));
        }

        $backupDir = rtrim($this->backups, '/') . '/update-' . gmdate('Ymd-His') . '-' . bin2hex(random_bytes(2));
        $replaced = [];
        $created = [];
        foreach ($plan as $rel) {
            $live = $this->root . '/' . $rel;
            if (is_file($live)) {
                $this->copy($live, $backupDir . '/files/' . $rel);
                $replaced[] = $rel;
            } else {
                $created[] = $rel;
            }
        }
        $this->write($backupDir . '/manifest.json', json_encode(['replaced' => $replaced, 'created' => $created], JSON_THROW_ON_ERROR));

        foreach ($plan as $rel) {
            $this->copy($this->staging . '/' . $rel, $this->root . '/' . $rel);
        }
        return ['applied' => $plan, 'backupDir' => $backupDir, 'replaced' => $replaced, 'created' => $created];
    }

    /** @return list<string> the files that were put back or removed */
    public function rollback(string $backupDir): array
    {
        $manifest = rtrim($backupDir, '/') . '/manifest.json';
        $data = is_file($manifest) ? json_decode((string) file_get_contents($manifest), true) : null;
        if (!is_array($data) || !isset($data['replaced'], $data['created'])) {
            throw new UpdateException("This is not an update backup folder: $backupDir");
        }
        foreach ($data['replaced'] as $rel) {
            if (!self::isAllowed($rel)) {
                throw new UpdateException("Not allowed in a rollback: $rel");
            }
            $this->copy(rtrim($backupDir, '/') . '/files/' . $rel, $this->root . '/' . $rel);
        }
        foreach ($data['created'] as $rel) {
            if (!self::isAllowed($rel)) {
                throw new UpdateException("Not allowed in a rollback: $rel");
            }
            @unlink($this->root . '/' . $rel);
        }
        $all = array_merge($data['replaced'], $data['created']);
        sort($all);
        return $all;
    }

    public function clearStaging(): void
    {
        $this->remove($this->staging);
    }

    private function copy(string $from, string $to): void
    {
        $dir = dirname($to);
        if (!is_dir($dir) && !mkdir($dir, 0755, true) && !is_dir($dir)) {
            throw new UpdateException("Cannot create the folder $dir");
        }
        $tmp = $to . '.part';
        if (!copy($from, $tmp) || !rename($tmp, $to)) {
            @unlink($tmp);
            throw new UpdateException("Cannot write $to");
        }
    }

    private function write(string $path, string $content): void
    {
        $dir = dirname($path);
        if (!is_dir($dir) && !mkdir($dir, 0755, true) && !is_dir($dir)) {
            throw new UpdateException("Cannot create the folder $dir");
        }
        file_put_contents($path, $content);
    }

    private function remove(string $path): void
    {
        if (is_dir($path)) {
            foreach (scandir($path) ?: [] as $f) {
                if ($f !== '.' && $f !== '..') {
                    $this->remove($path . '/' . $f);
                }
            }
            rmdir($path);
        } elseif (file_exists($path)) {
            unlink($path);
        }
    }
}
