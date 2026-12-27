/** The four rooms of the dock: their names and what is drawn for each. */
export type Room = 'home' | 'markets' | 'money' | 'activity';
export const ROOMS: readonly (readonly [Room, string, string])[] = [
  ['home', 'Home', 'M3 8.200 9 3l6 5.200V15H3zM7.200 15v-4h3.600v4'],
  ['markets', 'Markets', 'M3 13l3.600-4.500 3 2.500L15 4M11.200 4H15v3.800'],
  ['money', 'Money', 'M3 5.500h12v8.500H3zM3 5.500 12 3v2.500M11.800 9.800h.2'],
  ['activity', 'Activity', 'M2.500 9.500h3L7.500 4l3 10 2-4.500h3'],
];
