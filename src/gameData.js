export const GAME_CATALOG = {
  majority: {
    id: 'majority',
    name: 'Majority Match',
    tagline: 'Guess what most friends pick',
    minPlayers: 2,
    rounds: 3,
    summary: '3 rounds. Vote privately for the answer you think the majority will choose.',
  },
  oddword: {
    id: 'oddword',
    name: 'Odd Word Out',
    tagline: 'Spot who got the odd word',
    minPlayers: 3,
    rounds: 3,
    summary: 'Everyone gets a secret word — one player gets a slightly different one. Share clues in chat and vote out the odd one!',
  },
  mafia: {
    id: 'mafia',
    name: 'Mafia',
    tagline: 'Hidden roles & social deduction',
    minPlayers: 4,
    rounds: null,
    summary: '4+ players. Secret Mafia, Detective, and Villagers. Survive the night, debate in chat, and vote out the Mafia.',
  },
  movie: {
    id: 'movie',
    name: 'Movie Match',
    tagline: 'Guess movies by selected vibe',
    minPlayers: 2,
    rounds: 3,
    summary: 'Pick a movie vibe in the lobby. Guess the suggested film from emoji & plot clues across 4 options.',
  },
  mostlikely: {
    id: 'mostlikely',
    name: 'Most Likely To',
    tagline: 'Superlative group voting',
    minPlayers: 2,
    rounds: 3,
    summary: 'Extracted from classic party games: vote which player fits the prompt best. Matching the majority scores +1!',
  },
  wavelength: {
    id: 'wavelength',
    name: 'Wavelength Dial',
    tagline: 'Psychic spectrum guessing',
    minPlayers: 2,
    rounds: 3,
    summary: 'Inspired by Wavelength: one Psychic gives a clue for a hidden 0–100 target while everyone else dials in their guess.',
  },
};

export const MOVIE_VIBES = [
  { id: 'all', label: 'All Crowd Favorites' },
  { id: 'action', label: 'Action & Sci-Fi' },
  { id: 'comedy', label: 'Comedy & Feel-Good' },
  { id: 'animation', label: 'Animation & Family' },
  { id: 'thriller', label: 'Mystery & Thriller' },
];

export const WORD_PAIRS = [
  { id: 'coffee-tea', normal: 'Coffee', odd: 'Tea', hint: 'Morning drinks' },
  { id: 'pizza-burger', normal: 'Pizza', odd: 'Burger', hint: 'Comfort food' },
  { id: 'beach-pool', normal: 'Beach', odd: 'Swimming Pool', hint: 'Summer water' },
  { id: 'guitar-violin', normal: 'Guitar', odd: 'Violin', hint: 'String instruments' },
  { id: 'airplane-heli', normal: 'Airplane', odd: 'Helicopter', hint: 'Flying transport' },
  { id: 'cat-dog', normal: 'Dog', odd: 'Wolf', hint: 'Canines' },
  { id: 'netflix-youtube', normal: 'Netflix', odd: 'YouTube', hint: 'Video streaming' },
  { id: 'library-bookstore', normal: 'Library', odd: 'Bookstore', hint: 'Places with books' },
  { id: 'snow-rain', normal: 'Snow', odd: 'Hail', hint: 'Cold weather' },
  { id: 'sushi-ramen', normal: 'Sushi', odd: 'Ramen', hint: 'Japanese food' },
  { id: 'batman-spiderman', normal: 'Batman', odd: 'Spider-Man', hint: 'Superheroes' },
  { id: 'hotel-airbnb', normal: 'Hotel', odd: 'Cabin', hint: 'Travel stays' },
  { id: 'icecream-gelato', normal: 'Ice Cream', odd: 'Frozen Yogurt', hint: 'Frozen desserts' },
  { id: 'bicycle-scooter', normal: 'Bicycle', odd: 'Scooter', hint: 'Two-wheel rides' },
  { id: 'sun-moon', normal: 'Sun', odd: 'Moon', hint: 'In the sky' },
  { id: 'soccer-basketball', normal: 'Soccer', odd: 'Basketball', hint: 'Team sports' },
];

export const MOVIES = [
  {
    id: 'inception',
    title: 'Inception',
    vibe: 'action',
    era: '2010',
    emojis: '🌀 🛌 🏙️ ⏳',
    clue: 'A team of thieves plants an idea deep inside a target’s layered dreams.',
    pitch: 'Mind-bending heist thriller with iconic practical effects.',
  },
  {
    id: 'spider-verse',
    title: 'Spider-Man: Into the Spider-Verse',
    vibe: 'animation',
    era: '2018',
    emojis: '🕷️ 🎨 🌆 🎧',
    clue: 'A Brooklyn teen meets alternate-universe web-slingers to save reality.',
    pitch: 'Electric comic-book animation and an unforgettable soundtrack.',
  },
  {
    id: 'knives-out',
    title: 'Knives Out',
    vibe: 'thriller',
    era: '2019',
    emojis: '🔪 🏡 🕵️‍♂️ ☕',
    clue: 'A sharp-witted detective investigates a wealthy crime novelist’s suspicious death.',
    pitch: 'Cozy, funny modern whodunit packed with twists.',
  },
  {
    id: 'groundhog-day',
    title: 'Groundhog Day',
    vibe: 'comedy',
    era: '1993',
    emojis: '⏰ 🐾 ❄️ 🎹',
    clue: 'A grumpy weatherman relives the exact same February morning over and over.',
    pitch: 'Timeless feel-good comedy about second chances.',
  },
  {
    id: 'mad-max-fury-road',
    title: 'Mad Max: Fury Road',
    vibe: 'action',
    era: '2015',
    emojis: '🏜️ 🚛 🔥 🎸',
    clue: 'A high-speed desert chase across a wasteland led by a rebel war-rig driver.',
    pitch: 'Non-stop kinetic action with jaw-dropping stunts.',
  },
  {
    id: 'coco',
    title: 'Coco',
    vibe: 'animation',
    era: '2017',
    emojis: '🎸 💀 🌺 🎶',
    clue: 'A young musician accidentally crosses into the colorful Land of the Dead.',
    pitch: 'Heartwarming Pixar story about family and music.',
  },
  {
    id: 'get-out',
    title: 'Get Out',
    vibe: 'thriller',
    era: '2017',
    emojis: '🍵 🥄 📸 🧠',
    clue: 'A weekend trip to meet a girlfriend’s family turns deeply unsettling.',
    pitch: 'Razor-sharp social thriller full of clues.',
  },
  {
    id: 'game-night',
    title: 'Game Night',
    vibe: 'comedy',
    era: '2018',
    emojis: '🎲 🕵️ 🚗 💰',
    clue: 'Friends’ weekly board-game party turns into a real kidnapping mystery.',
    pitch: 'Fast, clever comedy made for a group watch.',
  },
  {
    id: 'interstellar',
    title: 'Interstellar',
    vibe: 'action',
    era: '2014',
    emojis: '🚀 🕳️ 🌽 ⌚',
    clue: 'Astronauts travel through a wormhole to find humanity a new home.',
    pitch: 'Emotional sci-fi epic with soaring Hans Zimmer music.',
  },
  {
    id: 'ratatouille',
    title: 'Ratatouille',
    vibe: 'animation',
    era: '2007',
    emojis: '🐀 👨‍🍳 🍲 🗼',
    clue: 'A tiny Paris rodent with gourmet taste secretly steers a clumsy kitchen helper.',
    pitch: 'Charming, hilarious love letter to food and creativity.',
  },
  {
    id: 'shutter-island',
    title: 'Shutter Island',
    vibe: 'thriller',
    era: '2010',
    emojis: '🏝️ ⛈️ 🕵️ 🏥',
    clue: 'Two U.S. Marshals investigate a vanished patient at an isolated island asylum.',
    pitch: 'Atmospheric mystery that keeps you guessing until the final frame.',
  },
  {
    id: 'palm-springs',
    title: 'Palm Springs',
    vibe: 'comedy',
    era: '2020',
    emojis: '🌴 💍 🦖 🔁',
    clue: 'Two wedding guests get stuck repeating the same desert celebration.',
    pitch: 'Breezy, smart rom-com with a sci-fi twist.',
  },
  {
    id: 'the-matrix',
    title: 'The Matrix',
    vibe: 'action',
    era: '1999',
    emojis: '🕶️ 💊 💻 🥋',
    clue: 'A hacker discovers reality is a simulation and joins a rebellion.',
    pitch: 'Genre-defining sci-fi action classic.',
  },
  {
    id: 'toy-story',
    title: 'Toy Story',
    vibe: 'animation',
    era: '1995',
    emojis: '🤠 🚀 🧸 🛏️',
    clue: 'A pull-string cowboy feels threatened when a flashy space ranger joins the bedroom.',
    pitch: 'The buddy-comedy animated classic that started it all.',
  },
  {
    id: 'gone-girl',
    title: 'Gone Girl',
    vibe: 'thriller',
    era: '2014',
    emojis: '📔 🔎 📺 💍',
    clue: 'When a wife disappears on her fifth anniversary, media suspicion turns on her husband.',
    pitch: 'Twisty psychological thriller that sparks fierce debate.',
  },
  {
    id: 'superbad',
    title: 'The Grand Budapest Hotel',
    vibe: 'comedy',
    era: '2014',
    emojis: '🏨 🧁 🖼️ 🚂',
    clue: 'A dapper concierge and his lobby boy race to clear a stolen-painting frame-up.',
    pitch: 'Whimsical, pastel-colored caper packed with dry humor.',
  },
];

export const MOST_LIKELY_PROMPTS = [
  'Who is most likely to accidentally reply-all to an entire company email?',
  'Who is most likely to survive longest in a zombie apocalypse?',
  'Who is most likely to become a viral meme by total accident?',
  'Who is most likely to forget why they walked into a room?',
  'Who is most likely to adopt three pets in one weekend?',
  'Who is most likely to pack 12 outfits for a 2-day trip?',
  'Who is most likely to cry laughing during a serious moment?',
  'Who is most likely to read the whole terms & conditions?',
  'Who is most likely to win a trivia night solo?',
  'Who is most likely to fall asleep first at movie night?',
  'Who is most likely to text "on my way" before getting out of bed?',
  'Who is most likely to start a 3-hour debate over pizza toppings?',
];

export const SPECTRUMS = [
  { id: 'temp', left: 'Ice Cold', right: 'Lava Hot' },
  { id: 'value', left: 'Overrated', right: 'Underrated' },
  { id: 'risk', left: 'Completely Safe', right: 'Total Chaos' },
  { id: 'cost', left: 'Cheap Thrill', right: 'Luxury Splurge' },
  { id: 'mood', left: 'Sleepy Sunday', right: 'Festival Energy' },
  { id: 'skill', left: 'Zero Effort', right: 'Masterclass' },
  { id: 'food', left: 'Plain Toast', right: 'Michelin Feast' },
  { id: 'tech', left: 'Stone Age', right: 'Sci-Fi Future' },
  { id: 'hero', left: 'Villain Move', right: 'Pure Heroism' },
  { id: 'weird', left: 'Totally Normal', right: 'Bizarre' },
  { id: 'movie', left: 'Popcorn Fluff', right: 'Deep Thinker' },
  { id: 'habit', left: 'Bad Habit', right: 'Life Hack' },
];

export function shuffleList(list) {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function pickFromPool(items, count, recentIds = new Set()) {
  const fresh = items.filter((item) => !recentIds.has(item.id));
  const used = items.filter((item) => recentIds.has(item.id));
  const pool = [...shuffleList(fresh), ...shuffleList(used)];
  return pool.slice(0, count);
}
