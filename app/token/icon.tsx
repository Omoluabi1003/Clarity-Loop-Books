import { ImageResponse } from "next/og";
import { TokenIconImage } from "@/components/TokenIconImage";

// The token's own 512px icon, generated for the /token segment only.
// The token manifest points its icons here, and browsers that read the
// segment's icon link get the same gold-key art. The root app's icon
// files are untouched.
export const size = { width: 512, height: 512 };
export const contentType = "image/png";

export default function TokenIcon() {
  return new ImageResponse(<TokenIconImage size={512} />, { ...size });
}
