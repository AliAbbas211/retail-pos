import * as ImageManipulator from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

export interface Photo {
  mime: 'image/jpeg';
  base64: string;
}

export type PhotoResult = { photo: Photo } | { denied: true } | undefined;

/** The server keeps pictures up to 300 KB (about 400,000 characters as base64). We aim well below that. */
export const MAX_BASE64_CHARS = 330_000;
const STEPS: Array<{ width: number; quality: number }> = [
  { width: 480, quality: 0.6 },
  { width: 400, quality: 0.5 },
  { width: 320, quality: 0.4 },
];

/** Take a photo with the camera, or pick one from the gallery, square-cropped and shrunk so that it is small on the phone and the server. */
export async function pickPhoto(source: 'camera' | 'library'): Promise<PhotoResult> {
  if (source === 'camera') {
    const allowed = await ImagePicker.requestCameraPermissionsAsync();
    if (!allowed.granted) return { denied: true };
  }
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 1 };
  const picked = source === 'camera' ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
  const uri = picked.canceled ? undefined : picked.assets[0]?.uri;
  if (!uri) return undefined;

  for (const step of STEPS) {
    const out = await ImageManipulator.manipulateAsync(uri, [{ resize: { width: step.width } }], {
      compress: step.quality,
      format: ImageManipulator.SaveFormat.JPEG,
      base64: true,
    });
    if (out.base64 && out.base64.length <= MAX_BASE64_CHARS) return { photo: { mime: 'image/jpeg', base64: out.base64 } };
  }
  return undefined;
}

/** For showing a just-picked photo before it is saved. */
export const previewUri = (p: Photo) => `data:${p.mime};base64,${p.base64}`;
