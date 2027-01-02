/**
 * German and Spanish in Search, whatever language the app is in: a friend whose screen is English still types "cierra la mitad de eth". Both become the English
 * line of the same meaning, and the one reader there is reads that. It comes with the first opening of Search, so no page waits for it.
 */
import { germanInEnglish } from './german/typed.ts';
import { inEnglish } from './spanish/typed.ts';

/**
 * Words that only Spanish has. Its reader of orders takes "a", "me" and "no" for Spanish as well, so without one of these an English line never gets there.
 */
const SPANISH =
  /(?<!\p{L})(?:compr(?:a|ar|o|e|ame|arme)|vend(?:e|er|o|eme)|cierr(?:a|o|e|ame)|cerrar|cancela(?:r|me)?|anula(?:r)?|quita(?:r|me)?|largo|corto|apalancamiento|mitad|todo|todas|todos|vuelta|invierte|invertir|pon(?:er|me|le)?|mueve|mover|sube|baja|d[oó]lares|av[ií]sa(?:me|r|rme)?|alerta|cuando|llegue|env[ií]a(?:r|le|me)?|manda(?:r|le|me)?|paga(?:r|le|me)?|transfiere|transferir|retira(?:r)?|saca(?:r)?|dep[oó]sita(?:r)?|ingresa(?:r)?|divide|dividir|pide|pedir|quiero|quisiera|necesito|arriesga(?:r|ndo)?|orden|[oó]rdenes|posici[oó]n|operaci[oó]n|oro|plata|petr[oó]leo|sin|con|por ciento)(?!\p{L})/iu;
/** "Stop con" and "sin" stand in no English line, and "orden" is a slip for "order": one of these alone is no proof. */
const WEAK = /^(?:orden|con|sin|todo|sube|plata|oro)$/iu;
export function alsoHeard(typed: string): string | null {
  const german = germanInEnglish(typed);
  if (german !== null) return german;
  const said = typed.match(new RegExp(SPANISH.source, 'giu')) ?? [];
  if (said.length && (said.length > 1 || !WEAK.test(said[0]!))) return inEnglish(typed);
  // A whole question or the whole name of a room is that in Spanish alone.
  const line = inEnglish(typed);
  return line !== null && !ORDER.test(line) ? line : null;
}
const ORDER = /^(?:buy|sell|long|short|flip|close|reduce|cancel|stop|target|risk|open|all|half|at|of|with|\$?\d)/;
