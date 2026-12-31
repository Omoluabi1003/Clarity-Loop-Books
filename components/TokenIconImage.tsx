// The CL Token's own icon art: a gold key on Quiet Studio navy, drawn
// with plain shapes so next/og can render it to PNG for the /token
// segment's icon routes (app/token/icon.tsx and app/token/apple-icon.tsx).
// The main studio app keeps its own icon files; this art belongs to the
// token alone, so the two home-screen apps never share a face.
//
// The key is drawn horizontally inside a wrapper that is then rotated,
// and it sits well inside the maskable safe zone: full-bleed navy, the
// key centred in the middle ~65% of the canvas.
export function TokenIconImage({ size }: { size: number }) {
  const navy = "#101d35";
  const gold = "#d9b45b";
  const u = size / 512; // one design unit at the 512 master size
  const bow = 196 * u;
  const bowBorder = 36 * u;
  const shaftWidth = 208 * u;
  const shaftHeight = 36 * u;
  const toothWidth = 36 * u;
  return (
    <div
      style={{
        width: size,
        height: size,
        backgroundColor: navy,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          transform: "rotate(-45deg)",
        }}
      >
        <div
          style={{
            width: bow,
            height: bow,
            borderRadius: "50%",
            border: `${bowBorder}px solid ${gold}`,
          }}
        />
        <div
          style={{
            display: "flex",
            position: "relative",
            width: shaftWidth,
            height: shaftHeight,
            backgroundColor: gold,
            marginLeft: -6 * u,
          }}
        >
          <div
            style={{
              position: "absolute",
              right: 52 * u,
              top: shaftHeight,
              width: toothWidth,
              height: 66 * u,
              backgroundColor: gold,
            }}
          />
          <div
            style={{
              position: "absolute",
              right: 0,
              top: shaftHeight,
              width: toothWidth,
              height: 92 * u,
              backgroundColor: gold,
            }}
          />
        </div>
      </div>
    </div>
  );
}
