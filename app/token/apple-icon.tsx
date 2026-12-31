import { ImageResponse } from "next/og";
import { TokenIconImage } from "@/components/TokenIconImage";

// The token's own 180px apple touch icon, generated for the /token
// segment only. iOS reads this link when Paul adds /token to his home
// screen, so the CL Token gets its gold-key face instead of inheriting
// the main studio app's apple icon. The root app's apple icon is
// untouched.
export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function TokenAppleIcon() {
  return new ImageResponse(<TokenIconImage size={180} />, { ...size });
}
