declare module 'fft.js' {
  export default class FFT {
    readonly size: number;
    constructor(size: number);
    createComplexArray(): Float64Array;
    realTransform(
      out: Float64Array | number[],
      input: Float32Array | Float64Array | number[],
    ): void;
    completeSpectrum(out: Float64Array | number[]): void;
  }
}
