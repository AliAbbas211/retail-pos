// Prints raw ESC/POS bytes straight to a receipt printer plugged into this computer by USB,
// using Chrome/Edge's WebUSB API -- no Android app, no OS print dialog, no driver needed.
// This is the primary, professional path for the web cashier app; `window.print()` (the system
// print dialog, used when a printer is set up as a normal OS/network printer) stays as a fallback
// wherever WebUSB isn't available (Firefox/Safari, or the browser declines).
//
// Not unit-tested: it is thin glue around a browser-only hardware API with no meaningful logic to
// test in isolation (same as the rest of this page's browser-API wiring) -- the byte-building it
// sends (renderReceipt/toEscPos) is already fully unit-tested in packages/pos-kit.

type UsbEndpoint = { endpointNumber: number; direction: 'in' | 'out' };
type UsbAlternate = { endpoints: UsbEndpoint[] };
type UsbInterface = { interfaceNumber: number; alternates: UsbAlternate[] };
type UsbConfiguration = { interfaces: UsbInterface[] };
type UsbDevice = {
  configuration: UsbConfiguration | null;
  opened: boolean;
  open(): Promise<void>;
  close(): Promise<void>;
  selectConfiguration(n: number): Promise<void>;
  claimInterface(n: number): Promise<void>;
  transferOut(endpointNumber: number, data: Uint8Array): Promise<{ status: string }>;
};
type UsbApi = {
  getDevices(): Promise<UsbDevice[]>;
  requestDevice(options: { filters: unknown[] }): Promise<UsbDevice>;
};

export function usbPrintingSupported(): boolean {
  return typeof navigator !== 'undefined' && 'usb' in navigator;
}

function usb(): UsbApi | undefined {
  return (navigator as unknown as { usb?: UsbApi }).usb;
}

function findOutEndpoint(device: UsbDevice): { interfaceNumber: number; endpointNumber: number } | undefined {
  for (const iface of device.configuration?.interfaces ?? []) {
    for (const alt of iface.alternates) {
      const out = alt.endpoints.find((e) => e.direction === 'out');
      if (out) return { interfaceNumber: iface.interfaceNumber, endpointNumber: out.endpointNumber };
    }
  }
  return undefined;
}

/** Asks the cashier to pick the USB printer once; Chrome remembers the grant after that. */
export async function requestUsbPrinter(): Promise<boolean> {
  const api = usb();
  if (!api) return false;
  try {
    await api.requestDevice({ filters: [] });
    return true;
  } catch {
    return false; // cashier closed the picker, or cancelled
  }
}

/** True if a USB printer is already paired with this browser (no prompt needed). */
export async function hasPairedUsbPrinter(): Promise<boolean> {
  const api = usb();
  if (!api) return false;
  const devices = await api.getDevices();
  return devices.length > 0;
}

/** Sends raw ESC/POS bytes to the first USB printer already paired with this browser. Returns false on any failure, so the caller can fall back to the system print dialog. */
export async function printUsbEscPos(bytes: Uint8Array): Promise<boolean> {
  const api = usb();
  if (!api) return false;
  try {
    const devices = await api.getDevices();
    const device = devices[0];
    if (!device) return false;
    if (!device.opened) await device.open();
    if (device.configuration === null) await device.selectConfiguration(1);
    const ep = findOutEndpoint(device);
    if (!ep) return false;
    await device.claimInterface(ep.interfaceNumber);
    const result = await device.transferOut(ep.endpointNumber, bytes);
    await device.close();
    return result.status === 'ok';
  } catch {
    return false;
  }
}
