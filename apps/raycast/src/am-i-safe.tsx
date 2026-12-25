import { AnswerView } from './ui/answer-view';
import { safeText } from './words';

export default function AmISafe() {
  return <AnswerView text={safeText} />;
}
