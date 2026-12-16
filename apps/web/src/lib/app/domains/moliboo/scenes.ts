// The seven real Moliboo home paintings, copied byte for byte from the
// native app (modula-native main ea9ddb79, MolibooHomeScenes.swift and
// Assets.xcassets/MolibooHome*.imageset/art.jpg, all 1120x2240, no
// characters, text or branding in any painting). New web filenames, per
// the immutable-cache lesson: changed content never reuses a name.
//
// standing is the native measured fraction of the painting where a figure
// stands on real ground. On the web it does double duty: object-position
// at that fraction aligns that point of the painting with the same
// fraction of the stage, so the DNA orb's contact shadow can sit on the
// painted ground instead of floating in front of a backdrop.
//
// Responsive derivatives, labelled as such: .r3w560/.r3w800 are resize-only
// copies of the same paintings (ImageMagick, quality 82, no crop, recolour
// or retouch), so a phone does not pay for the full 1120px original, which
// stays byte-identical and is still what a large, dense screen gets.
//
// A scene is cosmetic. This client reads no scene preference from the API
// and saves none, so the choice here is for this visit only and the copy
// says so; nothing is owned, priced or rare.

export interface MolibooScene {
  id: string;
  title: string;
  line: string;
  src: string;
  standing: number;
}

export const MOLIBOO_SCENES: MolibooScene[] = [
  { id: "meadow", title: "Meadow", line: "Hills, blossom and floating isles", src: "/moliboo-home-meadow.r3.jpg", standing: 0.7 },
  { id: "studio", title: "Studio", line: "Shelves, plants and warm light", src: "/moliboo-home-studio.r3.jpg", standing: 0.82 },
  { id: "library", title: "Library", line: "Books and a tall window", src: "/moliboo-home-library.r3.jpg", standing: 0.79 },
  { id: "seaside", title: "Seaside", line: "A quiet cove and a far lighthouse", src: "/moliboo-home-seaside.r3.jpg", standing: 0.68 },
  { id: "woodland", title: "Woodland", line: "Old trees, ferns and a stream", src: "/moliboo-home-woodland.r3.jpg", standing: 0.7 },
  { id: "cosy-home", title: "Cosy home", line: "A fireplace and a round rug", src: "/moliboo-home-cosy-home.r3.jpg", standing: 0.8 },
  { id: "starlit-hill", title: "Starlit hill", line: "Moonlight, lanterns and stars", src: "/moliboo-home-starlit-hill.r3.jpg", standing: 0.72 },
];

export function sceneById(id: string): MolibooScene {
  return MOLIBOO_SCENES.find((scene) => scene.id === id) ?? MOLIBOO_SCENES[0];
}

export const SCENE_SIZES = "(max-width: 700px) 100vw, 680px";
export function sceneSrcset(scene: MolibooScene): string {
  const stem = scene.src.replace(/\.r3\.jpg$/, "");
  return `${stem}.r3w560.jpg 560w, ${stem}.r3w800.jpg 800w, ${scene.src} 1120w`;
}
