import { expect, it } from 'vitest';
import { alsoHeard } from './also-heard.ts';

// Catches: a friend's "mach die hälfte von eth zu" and "pon el stop de sol en 52" ended in "I didn't understand that" because the screens are English.
it('hears German and Spanish, and hands on the amount as it was typed', () => {
  for (const [typed, line] of [
    ['mach die hälfte von eth zu', 'close half of eth'],
    ['dreh meinen btc trade um', 'flip btc'],
    ['storniere die dot order', 'cancel dot orders'],
    ['stop auf einstand', 'stop to entry'],
    ['wie läuft mein sol trade', 'how is my sol trade doing'],
    ['kauf für 200 dollar btc', 'buy $200 of btc'],
    ['schick anna 1.000 dollar', 'send $1.000 to anna'],
    ['geld einzahlen', 'deposit'],
    ['karte sperren', 'freeze my card'],
    ['acciones de tesla', 'tesla stock'],
    ['como va mi operacion de eth', 'how is my eth trade doing'],
    ['apalancamiento 5x', 'leverage 5x'],
  ] as const)
    expect(alsoHeard(typed), typed).toBe(line);
  expect(alsoHeard('cierra la mitad de eth')).toMatch(/half.*eth|eth.*half/);
});
// Whoever says "not", or an amount in another money, gets no order made out of the rest of the sentence.
it('makes nothing of a line it only half knows', () => {
  for (const typed of [
    'mach eth nicht zu',
    'kauf für 200 euro btc',
    'btc vielleicht kaufen',
    'no cierres eth',
    'mein bruder hat btc gekauft',
  ])
    expect(alsoHeard(typed) ?? '', typed).not.toMatch(/^(?:buy|sell|long|short|close|flip|send)/);
});
// Catches: the reader of Spanish took "a", "me" and "no" for Spanish and turned "move my stop to breakeven" into other words.
it('leaves English as it was typed', () => {
  for (const typed of [
    'long btc 500 stop 2%',
    'move my stop to breakeven',
    'close half my eth',
    'sell all my sol',
    'cancel all orders',
    'send anna 20 for dinner',
    'get me out of btc',
    'buy sol if it drops to 50',
    'no stop on eth please',
    'risk 100 on a btc long with a stop at 41000',
    'tell me when eth hits 1500',
    'what did i make on my largo trade',
    'stop limit order con btc',
    'flip me to short on sol',
    'a long on eth 200',
    'die hard',
    'was i up today',
  ])
    expect(alsoHeard(typed) ?? typed, typed).toBe(typed);
});
