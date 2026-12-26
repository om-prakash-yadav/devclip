export const gallery = [
  { id: "SeaSunset", title: "Sea Sunset", category: "Landscapes", by: "Sebastian Voortman", license: "CC0" },
  { id: "Road", title: "Forest Road", category: "Landscapes", by: "Joshua Welch", license: "CC0" },
  { id: "ColdWarm", title: "Cold & Warm", category: "Landscapes", by: "invisiblepower", license: "CC0" },
  { id: "Acrylic", title: "Acrylic", category: "Abstract", by: "Steve Johnson", license: "CC0" },
  { id: "Endless-shapes", title: "Endless Shapes", category: "Abstract", by: "Jakub Steiner", license: "CC BY-SA 3.0" },
  { id: "Symbolics-2", title: "Symbolics", category: "Abstract", by: "Jakub Steiner", license: "CC BY-SA 3.0" },
  { id: "adwaita-night", title: "Adwaita Night", category: "Dark", by: "Jakub Steiner", license: "CC BY-SA 3.0" },
  { id: "Dark_Ivy", title: "Dark Ivy", category: "Dark", by: "Garrett LeSage", license: "CC BY-SA 3.0" },
  { id: "LightWaves", title: "Light Waves", category: "Dark", by: "Skitterphoto", license: "CC0" },
];

export type Picture = typeof gallery[number];
export const liveScenes: Picture[] = [
  { id: "neon-rain", title: "Neon Rain", category: "Live Anime", by: "Neon skyline · Rain and reflections", license: "" },
  { id: "sunfall", title: "Sunfall", category: "Live Anime", by: "Maple pass · Autumn leaves and embers", license: "" },
];
export const pictures = [...gallery, ...liveScenes];
export const categories = [...new Set(pictures.map(p => p.category))];
export const isLive = (p?: Picture) => liveScenes.some(scene => scene.id === p?.id);
export function another(current: Picture) {
  const choices = pictures.filter(p => p.category === current.category && p.id !== current.id);
  return choices[Math.floor(Math.random() * choices.length)] ?? current;
}
