export const doors = ['home', 'money', 'trade', 'pay', 'more'] as const;
export type Door = (typeof doors)[number];
