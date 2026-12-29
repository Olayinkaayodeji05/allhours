// All mixes, artists and songs are invented. The browser synthesises the audio
// from the numbers here (tempo, root note, scale, seed), so there are no files.
const source = [
  { id: "small-hours", name: "Small Hours", hours: "12 to 5 am", start: 0, bg: "#12303b", fg: "#8fc1cf", text: "#ffffff",
    blurb: "Slow tones for when the street is empty.",
    sound: { bpm: 62, root: 45, scale: "minor", wave: "sine", beat: 0 },
    songs: [["Fridge Light", "Nell Oduya"], ["Taxi Rank, 3:10", "Quiet Cartography"], ["Second Blanket", "Ivo Marsh"], ["Nobody's Kitchen", "Nell Oduya"]] },
  { id: "first-light", name: "First Light", hours: "5 to 9 am", start: 5, bg: "#3f626f", fg: "#f6d79a", text: "#ffffff",
    blurb: "Gentle enough to wake up beside.",
    sound: { bpm: 76, root: 48, scale: "major", wave: "triangle", beat: 0 },
    songs: [["Kettle Song", "Paper Harbour"], ["Curtains East", "Tamsin Roe"], ["Bakery Queue", "Paper Harbour"], ["Dew on the Saddle", "Old Bicycle Club"]] },
  { id: "full-morning", name: "Full Morning", hours: "9 am to 12", start: 9, bg: "#bcd0cd", fg: "#12303b", text: "#10242c",
    blurb: "Steady pace, clear head.",
    sound: { bpm: 96, root: 50, scale: "major", wave: "triangle", beat: 1 },
    songs: [["Inbox Weather", "Desk Plant"], ["Two Trams Over", "Lina Okafor-Reyes"], ["Good Pen", "Desk Plant"], ["Window Seat Theory", "Marble Arcade"]] },
  { id: "long-lunch", name: "Long Lunch", hours: "12 to 5 pm", start: 12, bg: "#f2a71b", fg: "#4a2600", text: "#2b1700",
    blurb: "Sun overhead, nothing urgent.",
    sound: { bpm: 108, root: 43, scale: "dorian", wave: "sawtooth", beat: 1 },
    songs: [["Bench in the Sun", "Marble Arcade"], ["Tomato Season", "Sol Verane"], ["Half Day Friday", "The Side Doors"], ["Ice, No Straw", "Sol Verane"]] },
  { id: "golden-hour", name: "Golden Hour", hours: "5 to 9 pm", start: 17, bg: "#a04417", fg: "#ffd9a0", text: "#ffffff",
    blurb: "The walk home, the long way.",
    sound: { bpm: 116, root: 45, scale: "dorian", wave: "sawtooth", beat: 2 },
    songs: [["Long Shadows Only", "The Side Doors"], ["Rooftop Permission", "Kite Economy"], ["Last Ferry Back", "Tamsin Roe"], ["Orange Everything", "Kite Economy"]] },
  { id: "late-doors", name: "Late Doors", hours: "9 pm to 12", start: 21, bg: "#24505e", fg: "#f2a71b", text: "#ffffff",
    blurb: "Coats on the pile, lights down.",
    sound: { bpm: 124, root: 41, scale: "minor", wave: "square", beat: 2 },
    songs: [["Coat Check", "Velvet Turnstile"], ["Bassline to Zone 4", "Kite Economy"], ["Stamp on My Wrist", "Velvet Turnstile"], ["One More Then Bed", "Ivo Marsh"]] },
];

export const tracks = [];
export const mixes = source.map(({ songs, sound, ...info }, m) => ({
  ...info,
  trackIds: songs.map(([title, artist], i) => {
    const id = m * 4 + i + 1;
    tracks.push({
      id, title, artist, mixId: info.id, ...sound,
      bpm: sound.bpm + [0, 4, -4, 6][i],
      root: sound.root + [0, 5, 3, -2][i],
      seconds: 84 + ((id * 17) % 50),
      seed: id * 7919,
    });
    return id;
  }),
}));
export const trackIds = new Set(tracks.map((t) => t.id));
