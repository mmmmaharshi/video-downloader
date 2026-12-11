// gifenc ships no types; this declares the three functions the encoder uses.
declare module "gifenc" {
  export type GifPalette = readonly (readonly number[])[];
  export type GifFormat = "rgb565" | "rgb444" | "rgba4444";

  export interface GifFrameOptions {
    readonly delay?: number;
    readonly dispose?: number;
    readonly palette?: GifPalette;
    readonly transparent?: boolean;
    readonly transparentIndex?: number;
  }

  export interface GifEncoder {
    readonly bytes: () => Uint8Array<ArrayBuffer>;
    readonly finish: () => void;
    readonly writeFrame: (
      index: Uint8Array,
      width: number,
      height: number,
      options?: GifFrameOptions
    ) => void;
  }

  export const GIFEncoder: () => GifEncoder;
  export const applyPalette: (
    rgba: Uint8ClampedArray,
    palette: GifPalette,
    format?: GifFormat
  ) => Uint8Array;
  export const quantize: (
    rgba: Uint8ClampedArray,
    maxColors: number,
    options?: { readonly format?: GifFormat; readonly oneBitAlpha?: boolean }
  ) => GifPalette;
}
