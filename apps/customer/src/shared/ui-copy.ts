import { defineCopy, type UiLocale } from './i18n';
import { currentPreferences } from './preferences';
import type { HeldLevel, VerificationGap } from './verification-gap';

const messages = {
  unauthorized: 'Sign in to continue',
  forbidden: 'Access is restricted',
  not_mounted: 'This service is not connected',
  not_supported: 'This action isn’t supported',
  unreachable: 'Can’t connect right now',
  invalid_response: 'Information could not be verified',
  aborted: 'Request stopped',
  error: 'The request was refused',
  uncertain: 'Outcome not confirmed',
  signIn: 'Sign in',
  retry: 'Try again',
  loading: 'Loading information',
  closeDialog: 'Close dialog',
  beforeDispatch: 'Request stopped before dispatch.',
  accountChanged: 'The account context changed. Review the action again in the current account.',
  gatewayUnreachable: 'We couldn’t reach the service. Try again when the connection returns.',
  gatewayUncertain: 'No clear answer came back, so we can’t say yet whether it went through. Check that first, then try again.',
  unreadableRefusal: 'The request was refused and no explanation was given.',
  unreadableRead: 'The service sent a reply we couldn’t read.',
  unreadableWrite: 'The answer couldn’t be read, so we can’t say yet whether it went through. Check that first, then try again.',
  notSent: 'A new version is just starting, so this wasn’t sent. Try again in a moment.',
  serviceRefusal: 'The service refused this request.',
  serviceNoAnswer: 'The service didn’t answer. Try again in a moment.',
  serviceNotConnected: 'This service isn’t connected here.',
  unverifiedRead: 'The service response could not be verified.',
  unverifiedWrite: 'The answer couldn’t be verified, so we can’t say yet whether it went through. Check that first, then try again.',
  stopped: 'Request stopped.',
  serviceUnreachable: 'The service could not be reached. Try again when the connection returns.',
  connectionUncertain:
    'The connection ended before an answer came, so we can’t say yet whether it went through. Check that first, then try again.',
  checkUnanswered: 'No answer came back. This only checked the order, so nothing was sent. Try again in a moment.',
  loadFailed: 'This information could not be loaded.',
  passkeyIdentifier: 'Enter your email or handle before using a passkey.',
  passkeySecure: 'Passkeys require a secure browser connection.',
  passkeyAssertion: 'The passkey didn’t return a sign-in.',
  passkeySignInStopped: 'Passkey sign-in was cancelled or timed out.',
  passkeySignInFailed: 'The browser could not complete passkey sign-in.',
  passkeyMissing: 'The browser did not return a new passkey.',
  passkeyCreateStopped: 'Passkey creation was cancelled or timed out.',
  passkeyCreateFailed: 'The browser could not create this passkey.',
  verifyFirstTitle: 'Verify your identity first',
  verifyFirst: 'Verify your identity to use this.',
  verifyNeeds: 'Verify your identity to use this. It needs {level} verification.',
  verifyMoreTitle: 'Needs {level} verification',
  verifyHave: 'You have {level}.',
  verifyHaveTrading: 'You’re verified for trading only.',
  levelBasic: 'Basic',
  levelFull: 'Full',
  levelInstitutional: 'Institutional',
  verifyNow: 'Verify now',
  reference: 'Reference',
} as const;
export const uiCopy: ReturnType<typeof defineCopy<typeof messages>> = defineCopy('shared.ui', messages, {
  es: {
    unauthorized: 'Inicia sesión para continuar',
    forbidden: 'Acceso restringido',
    not_mounted: 'Este servicio no está conectado',
    not_supported: 'Esta acción no está disponible',
    unreachable: 'No se puede conectar ahora',
    invalid_response: 'No se pudo verificar la información',
    aborted: 'Solicitud detenida',
    error: 'La solicitud fue rechazada',
    uncertain: 'Resultado sin confirmar',
    signIn: 'Iniciar sesión',
    retry: 'Volver a intentar',
    loading: 'Cargando información',
    closeDialog: 'Cerrar diálogo',
    beforeDispatch: 'La solicitud se detuvo antes de enviarse.',
    accountChanged: 'La cuenta ha cambiado. Revisa la acción de nuevo en la cuenta actual.',
    gatewayUnreachable: 'No pudimos contactar con el servicio. Inténtalo cuando se restablezca la conexión.',
    gatewayUncertain: 'No llegó una respuesta clara y aún no sabemos si se realizó. Compruébalo antes de volver a intentarlo.',
    unreadableRefusal: 'La solicitud fue rechazada y no se dio ninguna explicación.',
    unreadableRead: 'El servicio envió una respuesta que no pudimos leer.',
    unreadableWrite: 'No se pudo leer la respuesta. Comprueba la solicitud original antes de volver a intentarlo.',
    notSent: 'Se está iniciando una nueva versión, así que no se envió. Inténtalo de nuevo en un momento.',
    serviceRefusal: 'El servicio rechazó esta solicitud.',
    serviceNoAnswer: 'El servicio no respondió. Inténtalo de nuevo en un momento.',
    serviceNotConnected: 'Este servicio no está conectado aquí.',
    unverifiedRead: 'No se pudo verificar la respuesta del servicio.',
    unverifiedWrite: 'No se pudo verificar la respuesta del servicio. Comprueba la solicitud original antes de volver a intentarlo.',
    stopped: 'Solicitud detenida.',
    serviceUnreachable: 'No se pudo contactar con el servicio. Inténtalo cuando se restablezca la conexión.',
    connectionUncertain:
      'La conexión terminó antes de confirmar el resultado. Comprueba la solicitud original antes de volver a intentarlo.',
    checkUnanswered:
      'No llegó ninguna respuesta. Esto solo comprobaba la orden, así que no se envió nada. Vuelve a intentarlo en un momento.',
    loadFailed: 'No se pudo cargar esta información.',
    passkeyIdentifier: 'Introduce tu correo o nombre de usuario antes de usar una clave de acceso.',
    passkeySecure: 'Las claves de acceso requieren una conexión segura en el navegador.',
    passkeyAssertion: 'La clave de acceso no devolvió un inicio de sesión.',
    passkeySignInStopped: 'El inicio de sesión con clave de acceso se canceló o agotó el tiempo.',
    passkeySignInFailed: 'El navegador no pudo completar el inicio de sesión con la clave de acceso.',
    passkeyMissing: 'El navegador no devolvió una nueva clave de acceso.',
    passkeyCreateStopped: 'La creación de la clave de acceso se canceló o agotó el tiempo.',
    passkeyCreateFailed: 'El navegador no pudo crear esta clave de acceso.',
    verifyFirstTitle: 'Verifica primero tu identidad',
    verifyFirst: 'Verifica tu identidad para usar esto.',
    verifyNeeds: 'Verifica tu identidad para usar esto. Hace falta el nivel {level}.',
    verifyMoreTitle: 'Hace falta el nivel {level}',
    verifyHave: 'Tienes el nivel {level}.',
    verifyHaveTrading: 'Tu verificación solo vale para operar.',
    levelBasic: 'Básico',
    levelFull: 'Completo',
    levelInstitutional: 'Institucional',
    verifyNow: 'Verificar ahora',
    reference: 'Referencia',
  },
  fr: {
    unauthorized: 'Connectez-vous pour continuer',
    forbidden: 'Accès restreint',
    not_mounted: 'Ce service n’est pas connecté',
    not_supported: 'Cette action n’est pas disponible',
    unreachable: 'Connexion impossible pour le moment',
    invalid_response: 'Les informations n’ont pas pu être vérifiées',
    aborted: 'Requête interrompue',
    error: 'La requête a été refusée',
    uncertain: 'Résultat non confirmé',
    signIn: 'Se connecter',
    retry: 'Réessayer',
    loading: 'Chargement des informations',
    closeDialog: 'Fermer la fenêtre',
    beforeDispatch: 'La requête a été interrompue avant son envoi.',
    accountChanged: 'Le compte a changé. Vérifiez à nouveau l’action dans le compte actuel.',
    gatewayUnreachable: 'Nous n’avons pas pu joindre le service. Réessayez lorsque la connexion sera rétablie.',
    gatewayUncertain: 'Aucune réponse claire n’est arrivée et nous ne savons pas encore si c’est passé. Vérifiez-le avant de réessayer.',
    unreadableRefusal: 'La requête a été refusée et aucune explication n’a été donnée.',
    unreadableRead: 'Le service a envoyé une réponse que nous n’avons pas pu lire.',
    unreadableWrite: 'La réponse n’a pas pu être lue. Vérifiez la requête initiale avant de réessayer.',
    notSent: 'Une nouvelle version démarre, donc rien n’a été envoyé. Réessayez dans un instant.',
    serviceRefusal: 'Le service a refusé cette requête.',
    serviceNoAnswer: 'Le service n’a pas répondu. Réessayez dans un instant.',
    serviceNotConnected: 'Ce service n’est pas connecté ici.',
    unverifiedRead: 'La réponse du service n’a pas pu être vérifiée.',
    unverifiedWrite: 'La réponse du service n’a pas pu être vérifiée. Vérifiez la requête initiale avant de réessayer.',
    stopped: 'Requête interrompue.',
    serviceUnreachable: 'Le service n’a pas pu être joint. Réessayez lorsque la connexion sera rétablie.',
    connectionUncertain:
      'La connexion a été interrompue avant la confirmation du résultat. Vérifiez la requête initiale avant de réessayer.',
    checkUnanswered:
      'Aucune réponse n’est arrivée. Il s’agissait seulement de vérifier l’ordre : rien n’a été envoyé. Réessayez dans un instant.',
    loadFailed: 'Ces informations n’ont pas pu être chargées.',
    passkeyIdentifier: 'Saisissez votre e-mail ou pseudonyme avant d’utiliser une clé d’accès.',
    passkeySecure: 'Les clés d’accès nécessitent une connexion sécurisée dans le navigateur.',
    passkeyAssertion: 'La clé d’accès n’a pas renvoyé de connexion.',
    passkeySignInStopped: 'La connexion par clé d’accès a été annulée ou a expiré.',
    passkeySignInFailed: 'Le navigateur n’a pas pu terminer la connexion par clé d’accès.',
    passkeyMissing: 'Le navigateur n’a pas renvoyé de nouvelle clé d’accès.',
    passkeyCreateStopped: 'La création de la clé d’accès a été annulée ou a expiré.',
    passkeyCreateFailed: 'Le navigateur n’a pas pu créer cette clé d’accès.',
    verifyFirstTitle: 'Vérifiez d’abord votre identité',
    verifyFirst: 'Vérifiez votre identité pour utiliser ceci.',
    verifyNeeds: 'Vérifiez votre identité pour utiliser ceci. Le niveau {level} est nécessaire.',
    verifyMoreTitle: 'Niveau {level} nécessaire',
    verifyHave: 'Vous avez le niveau {level}.',
    verifyHaveTrading: 'Votre vérification ne couvre que le trading.',
    levelBasic: 'Basique',
    levelFull: 'Complet',
    levelInstitutional: 'Institutionnel',
    verifyNow: 'Vérifier maintenant',
    reference: 'Référence',
  },
});

type SharedKey =
  | 'beforeDispatch'
  | 'accountChanged'
  | 'gatewayUnreachable'
  | 'gatewayUncertain'
  | 'unreadableRead'
  | 'unreadableWrite'
  | 'unreadableRefusal'
  | 'notSent'
  | 'serviceRefusal'
  | 'serviceNoAnswer'
  | 'serviceNotConnected'
  | 'unverifiedRead'
  | 'unverifiedWrite'
  | 'stopped'
  | 'serviceUnreachable'
  | 'connectionUncertain'
  | 'checkUnanswered'
  | 'loadFailed'
  | 'passkeyIdentifier'
  | 'passkeySecure'
  | 'passkeyAssertion'
  | 'passkeySignInStopped'
  | 'passkeySignInFailed'
  | 'passkeyMissing'
  | 'passkeyCreateStopped'
  | 'passkeyCreateFailed'
  | 'verifyFirst';
export type UiMessage = { key: SharedKey; gap?: VerificationGap };

export function uiMessage(message: UiMessage, locale: UiLocale = currentPreferences().language) {
  const { t } = uiCopy.forLocale(locale);
  if (!message.gap) return t(message.key);
  const words = verifyWords(t, message.gap);
  return words.short ? words.body : `${words.title}. ${words.body}`;
}

type UiT = ReturnType<typeof uiCopy.forLocale>['t'];
const LEVEL_KEY = { basic: 'levelBasic', full: 'levelFull', institutional: 'levelInstitutional' } as const;

export const levelName = (t: UiT, level: VerificationGap['needs']): string => t(LEVEL_KEY[level]);

/** The level the person holds, in a sentence; null for someone not verified yet, or when it isn't known. */
export function heldLevelWords(t: UiT, held: HeldLevel | null): string | null {
  if (held === null || held === 'none') return null;
  return held === 'trading' ? t('verifyHaveTrading') : t('verifyHave', { level: levelName(t, held) });
}

/** What a verification gate says: the level it needs and the level held. `short`: the body says it all without the title. */
export function verifyWords(t: UiT, gap: VerificationGap | undefined): { title: string; body: string; short: boolean } {
  if (!gap) return { title: t('verifyFirstTitle'), body: t('verifyFirst'), short: true };
  const level = levelName(t, gap.needs);
  const held = heldLevelWords(t, gap.held);
  return held === null
    ? { title: t('verifyFirstTitle'), body: t('verifyNeeds', { level }), short: true }
    : { title: t('verifyMoreTitle', { level }), body: held, short: false };
}
