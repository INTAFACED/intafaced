export type ScreenId =
  | 'home'
  | 'money'
  | 'coin'
  | 'trade/markets'
  | 'trade/desk'
  | 'trade/buy'
  | 'trade/convert'
  | 'trade/options'
  | 'trade/execution'
  | 'trade/terminal'
  | 'trade/otc'
  | 'trade/futures'
  | 'trade/margin'
  | 'trade/records'
  | 'charts'
  | 'pay'
  | 'more'
  | 'notifications'
  | 'account';

export interface ScreenProps {
  path: string;
  search: string;
  params: Record<string, string>;
}
