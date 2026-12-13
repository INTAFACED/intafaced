import { z } from 'zod';

const isoInstant = z.string().datetime({ offset: true });

export const academyGradeReportSchema = z.object({
  courseId: z.string().guid(),
  n: z.number().int().positive(),
  madeAt: isoInstant,
  madeBy: z.string().guid(),
  rows: z.number().int().min(0),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
export type AcademyGradeReport = z.infer<typeof academyGradeReportSchema>;

export const academyGradeReportsSchema = z.object({ courseId: z.string().guid(), reports: z.array(academyGradeReportSchema) });
export type AcademyGradeReports = z.infer<typeof academyGradeReportsSchema>;

export const academyMakeGradeReportInputSchema = z.object({ courseId: z.string().guid(), n: z.number().int().positive() }).strict();
export type AcademyMakeGradeReportInput = z.infer<typeof academyMakeGradeReportInputSchema>;

export const academyGradeReportFileInputSchema = academyMakeGradeReportInputSchema;
export const academyGradeReportFileSchema = academyGradeReportSchema.extend({ csv: z.string() });
export type AcademyGradeReportFile = z.infer<typeof academyGradeReportFileSchema>;
