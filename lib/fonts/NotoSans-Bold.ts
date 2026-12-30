// The NotoSans-Bold font program, stored as base64 text chunks under
// ./data and reassembled here into the data URL the export renderer
// decodes back into the exact original font bytes at load time.
// License: SIL Open Font License 1.1, see ./OFL.txt.
import chunk0 from "./data/NotoSans-Bold-00";
import chunk1 from "./data/NotoSans-Bold-01";

const base64 = [chunk0, chunk1].join("");

export default `data:font/ttf;base64,${base64}`;
