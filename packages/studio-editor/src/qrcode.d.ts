declare module 'qrcode' {
  interface Modules {
    size: number;
    data: boolean[];
  }
  interface Result {
    modules: Modules;
  }
  interface Options {
    errorCorrectionLevel?: 'L' | 'M' | 'Q' | 'H';
  }
  const QRCode: { create(value: string, options?: Options): Result };
  export default QRCode;
}
