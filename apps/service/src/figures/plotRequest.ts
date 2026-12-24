// A function plot as a model writes it, and the spec the renderer takes.
import { z } from 'zod';
import { codeString } from '../llm/schema.ts';

/** A function plot as a model writes it. */
export const plotRequestSchema = z.object({
  xRange: z.tuple([z.number(), z.number()]),
  yRange: z.tuple([z.number(), z.number()]),
  xScale: z.enum(['linear', 'log']).optional().describe('"log" for a logarithmic x axis (a positive range); default linear'),
  yScale: z.enum(['linear', 'log']).optional().describe('"log" for a logarithmic y axis (a positive range); default linear'),
  xLabel: z.string().nullable(),
  yLabel: z.string().nullable(),
  functions: z.array(z.object({ expr: codeString(), label: z.string().nullable(), domain: z.tuple([z.number(), z.number()]).nullable(), style: z.enum(['solid', 'dashed']).nullable() })),
  points: z.array(z.object({ x: z.number(), y: z.number(), label: z.string().nullable(), open: z.boolean().nullable() })).nullable(),
  asymptotes: z.array(z.object({ kind: z.enum(['vertical', 'horizontal']), value: z.number(), label: z.string().nullable() })).nullable(),
});

/** A plot as its check corrects it: with the texts placed in it, which the writer is not offered. */
export const plotCorrectionSchema = plotRequestSchema.extend({ annotations: z.array(z.object({ x: z.number(), y: z.number(), text: z.string() })).nullable() });

export function asPlotSpec(p: z.infer<typeof plotRequestSchema> & { annotations?: { x: number; y: number; text: string }[] | null }) {
  return {
    xRange: p.xRange, yRange: p.yRange, xScale: p.xScale ?? undefined, yScale: p.yScale ?? undefined, xLabel: p.xLabel ?? undefined, yLabel: p.yLabel ?? undefined,
    functions: p.functions.map((f) => ({ expr: f.expr, label: f.label ?? undefined, domain: f.domain ?? undefined, style: f.style ?? undefined })),
    points: (p.points ?? []).map((pt) => ({ x: pt.x, y: pt.y, label: pt.label ?? undefined, open: pt.open ?? undefined })),
    asymptotes: (p.asymptotes ?? []).map((a) => ({ kind: a.kind, value: a.value, label: a.label ?? undefined })),
    ...(p.annotations?.length ? { annotations: p.annotations } : {}),
  };
}
