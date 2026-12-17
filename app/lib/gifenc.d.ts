// gifenc ships no types; this declares the parts the encoder uses.
declare module "gifenc" {
  export type GifPalette = readonly (readonly number[])[];

  export interface GifEncoderOptions {
    readonly auto?: boolean;
  }

  export interface GifFrameOptions {
    readonly delay?: number;
    readonly first?: boolean;
    readonly palette?: GifPalette;
  }

  export interface GifEncoder {
    readonly bytes: () => Uint8Array<ArrayBuffer>;
    readonly finish: () => void;
    readonly writeHeader: () => void;
    readonly writeFrame: (
      index: Uint8Array,
      width: number,
      height: number,
      options: GifFrameOptions
    ) => void;
  }

  export const GIFEncoder: (options?: GifEncoderOptions) => GifEncoder;
  export const quantize: (
    rgba: Uint8ClampedArray,
    maxColors: number
  ) => GifPalette;
}
