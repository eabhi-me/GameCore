export const QUESTIONS = [
  {
    id: 'pineapple-pizza',
    prompt: 'Pineapple on pizza: where does this group stand?',
    choices: { A: 'Delicious — bring it on', B: 'Never — keep fruit off pizza' },
  },
  {
    id: 'early-or-late',
    prompt: 'Pick the curse you think most players would accept:',
    choices: { A: 'Always 15 minutes early', B: 'Always 15 minutes late' },
  },
  {
    id: 'seat-plane',
    prompt: 'On a 4-hour flight, which seat wins?',
    choices: { A: 'Window seat', B: 'Aisle seat' },
  },
  {
    id: 'morning-drink',
    prompt: 'Official morning fuel of this room:',
    choices: { A: 'Coffee', B: 'Tea or matcha' },
  },
  {
    id: 'cats-dogs',
    prompt: 'Which pet takes the crown here?',
    choices: { A: 'Dogs', B: 'Cats' },
  },
  {
    id: 'seasons',
    prompt: 'Which weather extreme would most people pick?',
    choices: { A: 'Endless summer heat', B: 'Crisp winter cold' },
  },
  {
    id: 'messages',
    prompt: 'How does this group prefer to get updates?',
    choices: { A: 'Short text messages', B: 'Voice notes' },
  },
  {
    id: 'vacation',
    prompt: 'Ideal weekend getaway:',
    choices: { A: 'Sunny beach town', B: 'Cozy mountain cabin' },
  },
  {
    id: 'breakfast',
    prompt: 'Superior breakfast vibe:',
    choices: { A: 'Sweet (pancakes & waffles)', B: 'Savory (eggs & toast)' },
  },
  {
    id: 'superpower',
    prompt: 'Which everyday superpower wins the room?',
    choices: { A: 'Never need sleep', B: 'Teleport anywhere nearby' },
  },
  {
    id: 'tacos-burgers',
    prompt: 'Friday night takeout showdown:',
    choices: { A: 'Tacos', B: 'Burgers' },
  },
  {
    id: 'night-morning',
    prompt: 'When is everyone at their best?',
    choices: { A: 'Early bird morning', B: 'Night owl midnight' },
  },
  {
    id: 'movie-night',
    prompt: 'Movie night tie-breaker:',
    choices: { A: 'Laugh-out-loud comedy', B: 'Edge-of-your-seat thriller' },
  },
  {
    id: 'book-movie',
    prompt: 'A great story drops — what do most people do?',
    choices: { A: 'Watch the movie first', B: 'Read the book first' },
  },
  {
    id: 'ice-cream',
    prompt: 'Classic scoop showdown:',
    choices: { A: 'Rich chocolate', B: 'Creamy vanilla' },
  },
  {
    id: 'phone-perk',
    prompt: 'Pick one phone upgrade for life:',
    choices: { A: 'Battery never dies', B: 'Instant Wi-Fi everywhere' },
  },
  {
    id: 'fry-style',
    prompt: 'Best fry shape on the menu:',
    choices: { A: 'Crispy shoestring fries', B: 'Seasoned curly fries' },
  },
  {
    id: 'music-drive',
    prompt: 'Road trip audio pick:',
    choices: { A: 'Sing-along playlist', B: 'True-story podcast' },
  },
];

/**
 * Picks `count` distinct questions, avoiding `recentIds` when possible.
 * @param {number} count
 * @param {Set<string>} [recentIds]
 */
export function pickQuestions(count, recentIds = new Set()) {
  const fresh = QUESTIONS.filter((q) => !recentIds.has(q.id));
  const used = QUESTIONS.filter((q) => recentIds.has(q.id));

  const shuffle = (list) => {
    const arr = [...list];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  };

  const pool = [...shuffle(fresh), ...shuffle(used)];
  return pool.slice(0, count);
}
