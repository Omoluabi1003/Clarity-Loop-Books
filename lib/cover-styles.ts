// Cover Studio style gallery. Each style is a finished direction an author
// can pick without knowing any design language: a name, the kind of book it
// suits, and its recipe in plain words (the scene, the mood, the colours).
// The recipe is shown to the author exactly as written here, and the same
// words feed the art prompt in lib/cover-prompt.ts, so what the author
// reads is what the artist is asked for. Every style also carries a
// finished piece of generated artwork (artUrl, served by the app's
// own /cover-art route from cover-art-src; how each piece was made is
// recorded in public/covers/CREDITS.md):
// the gallery shows that art with the author's own title, subtitle and
// name set over it, clearly labelled a sample design, and the author can
// start from that artwork directly. The artwork is a studio sample,
// never presented as the author's own generated cover.

export interface CoverStyle {
  id: string;
  name: string;
  genre: string;
  /** The scene the style starts from, in plain words. */
  scene: string;
  /** The feeling the cover should carry, in plain words. */
  mood: string;
  /** The colours, in plain words. */
  colours: string;
  /** The same recipe as one prompt fragment for the image model. */
  promptFragment: string;
  /** The style's finished sample artwork, a generated image with no
      words in it, served by the app's /cover-art route. */
  artUrl: string;
}

export const COVER_STYLES: CoverStyle[] = [
  {
    id: "quiet-dawn",
    name: "Quiet Dawn",
    genre: "Memoir",
    scene: "One small wooden boat resting on calm water at first light",
    mood: "Gentle and reflective, like remembering something kindly",
    colours: "Soft gold and pale blue",
    promptFragment: "a single weathered wooden rowboat resting on calm water at dawn, soft golden light, gentle and reflective mood, soft gold and pale blue colours",
    artUrl: "/cover-art/quiet-dawn.jpg",
  },
  {
    id: "the-old-house",
    name: "The Old House",
    genre: "Memoir",
    scene: "A family house at dusk with one window lit warm",
    mood: "Warm and remembering, the feeling of going back home",
    colours: "Deep evening blue with one warm amber window",
    promptFragment: "a single family house at dusk with one warmly lit window, deep evening blue with warm amber light, warm nostalgic mood",
    artUrl: "/cover-art/the-old-house.jpg",
  },
  {
    id: "the-open-road",
    name: "The Open Road",
    genre: "Self-help",
    scene: "One straight road running through open land to the horizon",
    mood: "Hopeful and forward looking, a journey just beginning",
    colours: "Warm earth tones under a wide bright sky",
    promptFragment: "a single straight road running through open land toward the horizon at sunrise, warm earth tones under a wide bright sky, hopeful forward looking mood",
    artUrl: "/cover-art/the-open-road.jpg",
  },
  {
    id: "first-step",
    name: "First Step",
    genre: "Self-help",
    scene: "A short flight of stone steps climbing toward open light",
    mood: "Encouraging and calm, one step at a time",
    colours: "Clean ivory stone with fresh green at the edges",
    promptFragment: "a short flight of worn stone steps climbing toward open daylight, clean ivory stone with fresh green at the edges, encouraging calm mood",
    artUrl: "/cover-art/first-step.jpg",
  },
  {
    id: "light-through-the-window",
    name: "Light Through the Window",
    genre: "Faith",
    scene: "One tall church window with morning light streaming through it",
    mood: "Reverent and peaceful, a quiet place of prayer",
    colours: "Deep navy shadows with gold light",
    promptFragment: "a single tall church window with morning light streaming through it into a quiet dark room, deep navy shadows with gold light, reverent peaceful mood",
    artUrl: "/cover-art/light-through-the-window.jpg",
  },
  {
    id: "the-olive-branch",
    name: "The Olive Branch",
    genre: "Faith",
    scene: "One olive branch held against a soft open sky",
    mood: "Peaceful and restoring, hope after a hard season",
    colours: "Sage green and warm cream",
    promptFragment: "a single olive branch against a soft open sky at golden hour, sage green and warm cream colours, peaceful restoring mood",
    artUrl: "/cover-art/the-olive-branch.jpg",
  },
  {
    id: "city-at-sunrise",
    name: "City at Sunrise",
    genre: "Business",
    scene: "One city skyline seen from below as the sun comes up",
    mood: "Ambitious and confident, a new day of work",
    colours: "Slate grey towers with gold morning light",
    promptFragment: "a city skyline seen from below at sunrise, slate grey towers with gold morning light, ambitious confident mood",
    artUrl: "/cover-art/city-at-sunrise.jpg",
  },
  {
    id: "the-compass",
    name: "The Compass",
    genre: "Business",
    scene: "One brass compass resting on a paper map",
    mood: "Clear direction and quiet trust, knowing the way",
    colours: "Leather brown and polished brass",
    promptFragment: "a single brass compass resting on a paper map, leather brown and polished brass colours, clear headed trustworthy mood",
    artUrl: "/cover-art/the-compass.jpg",
  },
  {
    id: "the-forest-path",
    name: "The Forest Path",
    genre: "Fiction",
    scene: "One narrow path through tall trees toward light in the distance",
    mood: "Mysterious and inviting, a story about to begin",
    colours: "Deep green with pale mist",
    promptFragment: "a single narrow path through tall trees toward pale light in the distance, deep green with soft mist, mysterious inviting mood",
    artUrl: "/cover-art/the-forest-path.jpg",
  },
  {
    id: "the-lighthouse",
    name: "The Lighthouse",
    genre: "Fiction",
    scene: "One lighthouse on dark rocks sending its beam across the night sea",
    mood: "Dramatic and steadfast, danger and guidance together",
    colours: "Midnight blue with a white beam of light",
    promptFragment: "a single lighthouse on dark rocks sending a beam of light across the night sea, midnight blue with a white beam, dramatic steadfast mood",
    artUrl: "/cover-art/the-lighthouse.jpg",
  },
];

export function getCoverStyle(id: string): CoverStyle | undefined {
  return COVER_STYLES.find((style) => style.id === id);
}
