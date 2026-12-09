import 'server-only';
import { rgb } from 'pdf-lib';

// F57 step 0: the colours of the three studio PDFs in one place, values unchanged from each document.
// pdf-lib cannot read CSS variables, so these are the PDF counterparts of the --rs-os-* tokens.
// The small differences between documents are kept on purpose; aligning them is a visible change for step 1.
export const pdfPalette = {
  timesheet: { ink: rgb(.09,.13,.12), emerald: rgb(.025,.30,.23), muted: rgb(.29,.35,.32), rule: rgb(.83,.88,.85), mist: rgb(.94,.97,.95) },
  receptionDocument: { ink: rgb(.07,.15,.13), green: rgb(.025,.30,.23), muted: rgb(.27,.36,.33), rule: rgb(.80,.86,.83), highlight: rgb(.91,.95,.93) },
  orderCard: { ink: rgb(.075,.15,.13), green: rgb(.025,.30,.23), muted: rgb(.27,.36,.32), rule: rgb(.80,.85,.82), pale: rgb(.94,.96,.94) },
} as const;
