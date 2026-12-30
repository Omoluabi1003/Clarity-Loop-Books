declare module "mammoth" {
  export interface MammothResult {
    value: string;
    messages: { type: string; message: string }[];
  }
  export function extractRawText(options: { arrayBuffer: ArrayBuffer } | { buffer: Buffer }): Promise<MammothResult>;
}
