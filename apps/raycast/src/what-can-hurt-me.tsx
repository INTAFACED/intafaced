import { AnswerView } from './ui/answer-view';
import { hurtText } from './words';

export default function WhatCanHurtMe() {
  return <AnswerView text={hurtText} />;
}
