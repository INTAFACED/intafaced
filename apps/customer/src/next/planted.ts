export {};
declare global {
  interface Window {
    __planted?: () => void;
  }
}
