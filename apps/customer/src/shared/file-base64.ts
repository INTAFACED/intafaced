import { dayIn } from './time';

export function base64Of(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
    reader.readAsDataURL(file);
  });
}

export const kib = (bytes: number) => Math.ceil(bytes / 1024);

export function localToday(now = new Date()): string {
  return dayIn(now, 'device');
}
