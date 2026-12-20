// Local mock data only — no Starlog backend, no credentials, no network.
export type Entry = {
  id: string;
  date: string;
  prompt: string;
  body: string;
};

export const todaysPrompt =
  'What is one small thing that went right today, and who made it easier?';

export const seedEntries: Entry[] = [
  {
    id: 'mock-3',
    date: 'Yesterday',
    prompt: 'Sketch or describe one leftover from yesterday — not the food, a small moment.',
    body: 'The light in the kitchen in the late afternoon. The cats found the warm spot before I did.',
  },
  {
    id: 'mock-2',
    date: 'Two days ago',
    prompt: 'What are you making, and what is the next smallest step?',
    body: 'The tulip stem is past halfway. Next step is just finishing the round I am on, nothing bigger.',
  },
  {
    id: 'mock-1',
    date: 'Last week',
    prompt: 'Name a person whose energy you want more of around you.',
    body: 'People who explore the solution space instead of saying no. Noted, again.',
  },
];
