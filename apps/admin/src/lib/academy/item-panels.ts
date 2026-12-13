import type { AcademyOutlineItemKind } from '@intafaced/contracts/academy-courses';
import type { Part } from '@/lib/part';

type LessonRead = { readonly lesson: Part<{ readonly item: { readonly kind: AcademyOutlineItemKind } }> };
type AssignmentRead = { readonly assignment: Part<unknown> };
type QuizRead = { readonly quiz: Part<unknown> };

export interface ItemPanels<A, Q> {
  readonly assignment: A | null;
  readonly quiz: Q | null;
}

const notFound = (part: Part<unknown>, code: string) => part.kind === 'failed' && part.code === code;

export function itemPanels<A extends AssignmentRead, Q extends QuizRead>(lesson: LessonRead, assignment: A, quiz: Q): ItemPanels<A, Q> {
  if (lesson.lesson.kind === 'ok') {
    const kind = lesson.lesson.data.item.kind;
    return { assignment: kind === 'assignment' ? assignment : null, quiz: kind === 'quiz' ? quiz : null };
  }
  return {
    assignment: notFound(assignment.assignment, 'academy.assignment_not_found') ? null : assignment,
    quiz: notFound(quiz.quiz, 'academy.quiz_not_found') ? null : quiz,
  };
}
