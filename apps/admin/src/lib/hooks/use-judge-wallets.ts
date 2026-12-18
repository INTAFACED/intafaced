'use client';
import { useEffect, useState } from 'react';
import { watchWallets, type JudgeWallet } from '@/lib/judge-wallet';

export function useJudgeWallets(): readonly JudgeWallet[] {
  const [wallets, setWallets] = useState<readonly JudgeWallet[]>([]);
  useEffect(() => watchWallets((found) => setWallets((now) => [...now.filter((w) => w.id !== found.id), found])), []);
  return wallets;
}
