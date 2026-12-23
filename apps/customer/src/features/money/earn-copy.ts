import { defineCopy } from '../../shared/i18n';
const messages = {
  description: 'Save in a pool and earn interest. Interest earned so far and closed savings aren’t shown on this page.',
  locked: 'Fixed-term principal cannot be withdrawn before maturity.',
  position: 'Position reference',
  readFailed: 'Current {subject} could not be checked. No request was sent. Close this review and refresh before trying again.',
  subjectPosition: 'owned position and maturity',
  subjectPool: 'configured pool terms',
  changed: 'The reviewed position, pool or configuration has changed. No request was sent. Close this review and refresh.',
  thresholdHint: 'Keep this exact positive quantity in your main account. This instruction reserves no funds.',
  refresh: 'Refresh',
} as const;

const es = {
  description:
    'Ahorra en un fondo y gana intereses. Los intereses ganados hasta ahora y los ahorros cerrados no se muestran en esta página.',
  locked: 'El capital a plazo fijo no puede retirarse antes del vencimiento.',
  position: 'Referencia de la posición',
  readFailed:
    'No se pudo comprobar el estado actual de {subject}. No se ha enviado ninguna solicitud. Cierra esta revisión y actualiza antes de volver a intentarlo.',
  subjectPosition: 'posición de tu titularidad y su vencimiento',
  subjectPool: 'condiciones del fondo configurado',
  changed:
    'La posición, el fondo o la configuración revisados han cambiado. No se ha enviado ninguna solicitud. Cierra esta revisión y actualiza.',
  thresholdHint: 'Conserva esta cantidad positiva exacta en tu cuenta principal. Esta instrucción no reserva fondos.',
  refresh: 'Actualizar',
} as const;
const fr = {
  description:
    'Épargne dans une réserve et gagne des intérêts. Les intérêts déjà gagnés et l’épargne clôturée ne sont pas affichés sur cette page.',
  locked: 'Le capital à durée fixe ne peut pas être retiré avant l’échéance.',
  position: 'Référence de la position',
  readFailed:
    'Vérification actuelle impossible : {subject}. Aucune demande n’a été envoyée. Ferme cette vérification et actualise avant de réessayer.',
  subjectPosition: 'position qui t’appartient et son échéance',
  subjectPool: 'conditions du fonds configuré',
  changed:
    'La position, le fonds ou la configuration vérifiés ont changé. Aucune demande n’a été envoyée. Ferme cette vérification et actualise.',
  thresholdHint: 'Conserve cette quantité positive exacte dans ton compte principal. Cette instruction ne réserve aucun fonds.',
  refresh: 'Actualiser',
} as const;
export const earnCopy = defineCopy('customer.money.earn', messages, { es, fr });
