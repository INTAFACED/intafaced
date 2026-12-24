import { defineCopy } from '../../shared/i18n';

export const securityCopy = defineCopy(
  'account.security',
  {
    title: 'Security',
    description: 'Passkeys, two-step sign-in and where you’re signed in.',
    explain:
      'Each change here is checked against the account you are signed in to, and some ask you to confirm it is you first. Removing your only passkey signs you out everywhere, this device included, and revokes your API keys; removing one of several does neither. Signing out everywhere ends every session, this device included.',
    passkeys: 'Passkeys',
    stepUpBody:
      'This change needs your second step first. Confirm it is you with your authenticator code or a passkey, and the change goes ahead.',
    stepUpConfirm: 'Confirm it is you',
    stepUpChanged: 'This page changed while you confirmed. Close this and try the change again.',
    stepUpWhy: 'This changes how you sign in, so we check it is you first.',
    add: 'Add passkey',
    addBody:
      'Press Add passkey and your device asks you to confirm with your fingerprint, face, screen lock or security key. Once you confirm, the passkey is added to your account.',
    empty: 'No passkeys yet',
    emptyBody: 'Add a passkey to sign in using your device or security key.',
    window: 'Showing up to {limit} passkeys.',
    maximum: 'Up to 200 passkeys are shown; older ones are not listed.',
    refresh: 'Refresh passkeys',
    expand: 'Show more',
    added: 'Added {time}',
    reviewRemoval: 'Remove',
    reviewCredential: 'Remove passkey {id}',
    removeTitle: 'Remove this passkey?',
    removeBody:
      'If this is your only passkey, removing it signs you out everywhere, this device included, and revokes your API keys. If you have another, you stay signed in.',
    remove: 'Remove passkey',
    owner: 'Account',
    credential: 'Reviewed credential',
    request: 'Original request',
    authenticator: 'Authenticator app',
    authenticatorBody: 'Set up an authenticator app and keep your recovery codes somewhere safe.',
    statusBoundary: 'Status is not available here. The service checks your account when you start setup.',
    memory: 'Your setup key and recovery codes are shown once. Save them before you leave this page.',
    start: 'Start authenticator setup',
    startReview: 'Review authenticator setup',
    replacement: 'Starting a new setup replaces any pending setup for this account. It does not recover an unconfirmed confirmation.',
    continue: 'Continue this authenticator setup',
    setupReady: 'Authenticator setup is ready. Confirmation is still required.',
    setupBody: 'Scan the QR code with your authenticator app, or add the setup key by hand, then enter its current six-digit code.',
    qrLabel: 'QR code for your authenticator app',
    qrFailed: 'The QR code couldn’t be drawn. Show the setup key and add it to your app by hand.',
    setupKey: 'Authenticator setup key',
    showKey: 'Show setup key',
    hideKey: 'Hide setup key',
    uri: 'Setup URI',
    code: 'Six-digit authenticator code',
    confirm: 'Confirm authenticator',
    recoveryTitle: 'Your recovery codes',
    recoveryOnce:
      'Each code signs you in once if you lose your phone. Write them down or keep them somewhere safe: this page shows them only now.',
    recoveryUnknown:
      'We could not tell whether your authenticator was turned on. If it was, these are its recovery codes, so keep them. The Security checklist at the top of this page shows whether it is on. If it shows it is off, these codes do nothing: contact Support with the references above.',
    recoverySaved: 'I saved them',
    recoveryCheck: 'I wrote these codes down or stored them somewhere safe',
    confirmationAccepted: 'The service accepted the original authenticator confirmation. Save your recovery codes before leaving.',
    newSetup: 'Review a new setup',
    globalBody: 'Sign out of every device, including this one.',
    globalReview: 'Sign out everywhere',
    globalTitle: 'Sign out everywhere?',
    globalConsequence: 'This ends live sessions for the reviewed account. Passkeys and authenticator setup are separate.',
    logout: 'Sign out everywhere',
    unknown: 'Confirmation not received',
    unknownBody: 'The original action was sent and its result is still unknown. Do not repeat this action.',
    logoutUnknownBody:
      'Sign out everywhere was sent and its result is still unknown. Signing out everywhere again is safe: it ends the same sessions, and a confirmed sign-out clears this notice.',
    lookup: 'A current list or status cannot confirm this original request. These references stay available when you return.',
    preparationUnknown: 'Setup result not received',
    optionsBoundary:
      'Preparation was requested, but no account credential registration was sent. Adding a passkey again is a separate choice; the earlier request stays unconfirmed.',
    setupBoundary:
      'Setup was requested, but no authenticator confirmation was sent. A new setup replaces any pending setup; the earlier request stays unconfirmed.',
    support: 'Contact Support',
    options: 'Passkey preparation',
    register: 'Passkey registration',
    removeKind: 'Passkey removal',
    setup: 'Authenticator setup',
    confirmKind: 'Authenticator confirmation',
    logoutKind: 'Global sign-out',
    sent: 'Sending the original action',
    receipt: 'Security action result',
    registered: 'The service registered the original browser credential.',
    removed: 'The service removed the reviewed credential.',
    notRemoved: 'No credential was removed. It may be absent or outside this account. This does not recover an earlier unknown request.',
    signedOut: {
      one: 'The service ended {count} live session for the original account.',
      other: 'The service ended {count} live sessions for the original account.',
    },
    changed: 'The account, session or original review changed. No further security action was sent.',
    keyChanged: 'The passkey changed or is no longer in the list. Nothing was removed. Refresh and review again.',
    setupChanged: 'Another setup replaced this original setup. Its old key is hidden. Review a new setup to continue.',
    storage: 'The original request cannot be safely saved or read on this device. No new security action is sent.',
    guardRetained: 'Result received; browser record kept',
    guardBody:
      'A known result was received, but the record this browser saved for it could not be cleared safely. Contact Support before another action in this group.',
    another: 'Another tab is preparing or sending a security action for this account. Nothing was sent here.',
    locks: 'This browser can’t do this safely. Nothing was sent. Try Chrome, Safari or Firefox.',
    unsupported:
      'This browser can’t make a passkey here, so nothing was added to your account. Use an authenticator app instead, or open this page in an up-to-date Chrome, Safari or Firefox.',
    cancelled: 'Adding the passkey was cancelled, so nothing changed on your account. Press Add passkey to try again.',
    ceremonyFailed:
      'Your device couldn’t make the passkey, so nothing was added to your account. Press Add passkey to try again, or use an authenticator app instead.',
    useAuthenticator: 'Use an authenticator app',
    setupBack: 'Back',
    setupCodeWrong: 'That code didn’t match. Check your authenticator app and enter the code it shows now.',
    setupOn: 'Your authenticator app is on. Save your recovery codes before you go on.',
    setupUnknown:
      'We couldn’t tell whether your authenticator app was turned on. If it was, these are its recovery codes, so keep them. We check again when you go on.',
    setupNextCode: 'When you are asked for a code next, wait for a new one in your app. The code you just used works only once.',
    blockedSessions: 'Global sign-out is unconfirmed. Session revocations remain blocked; the live list is available for inspection.',
    inspectSessions: 'Refresh session inspection',
  } as const,
  {
    es: {
      title: 'Seguridad',
      description: 'Claves de acceso, configuración del autenticador y sesiones abiertas.',
      passkeys: 'Claves de acceso',
      stepUpBody:
        'Este cambio necesita antes tu segundo paso. Confirma que eres tú con el código de tu autenticador o una clave de acceso y el cambio continúa.',
      stepUpConfirm: 'Confirmar que eres tú',
      stepUpChanged: 'Esta página cambió mientras confirmabas. Cierra esto y vuelve a intentar el cambio.',
      stepUpWhy: 'Esto cambia cómo inicias sesión, así que primero comprobamos que eres tú.',
      add: 'Añadir clave de acceso',
      addBody:
        'Pulsa Añadir clave de acceso y tu dispositivo te pedirá confirmar con tu huella, tu cara, el bloqueo de pantalla o una llave de seguridad. Al confirmar, la clave se añade a tu cuenta.',
      empty: 'No se devolvieron claves de acceso',
      emptyBody: 'Añade una clave para iniciar sesión con tu dispositivo o llave de seguridad.',
      window: 'Se muestran hasta {limit} claves de acceso.',
      maximum: 'Se muestran hasta 200 claves de acceso; las más antiguas no aparecen.',
      refresh: 'Actualizar claves de acceso',
      expand: 'Mostrar más',
      added: 'Añadida el {time}',
      reviewRemoval: 'Revisar eliminación',
      reviewCredential: 'Revisar eliminación de la credencial {id}',
      removeTitle: '¿Eliminar esta clave de acceso?',
      removeBody:
        'Si es tu única clave de acceso, al eliminarla se cierra la sesión en todas partes, también en este dispositivo, y se revocan tus claves API. Si tienes otra, sigues con la sesión iniciada.',
      remove: 'Eliminar clave de acceso',
      owner: 'Cuenta',
      credential: 'Credencial revisada',
      request: 'Solicitud original',
      authenticator: 'Aplicación de autenticación',
      authenticatorBody: 'Configura una aplicación de autenticación y guarda los códigos de recuperación en un lugar seguro.',
      statusBoundary: 'El estado no está disponible aquí. El servicio comprueba tu cuenta al iniciar la configuración.',
      memory:
        'La clave y los códigos de recuperación solo se muestran en la vista que los recibió. Se descartan al salir de este contexto.',
      start: 'Iniciar configuración del autenticador',
      startReview: 'Revisar configuración del autenticador',
      replacement:
        'Una nueva configuración reemplaza cualquier configuración pendiente de esta cuenta. No recupera una confirmación sin resultado conocido.',
      continue: 'Continuar esta configuración',
      setupReady: 'La configuración del autenticador está lista. Aún debes confirmarla.',
      setupBody:
        'Escanea el código QR con tu aplicación de autenticación, o añade la clave a mano, e introduce su código actual de seis dígitos.',
      qrLabel: 'Código QR para tu aplicación de autenticación',
      qrFailed: 'No se pudo dibujar el código QR. Muestra la clave de configuración y añádela a mano en tu aplicación.',
      setupKey: 'Clave de configuración del autenticador',
      showKey: 'Mostrar clave de configuración',
      hideKey: 'Ocultar clave de configuración',
      uri: 'URI de configuración',
      code: 'Código de seis dígitos del autenticador',
      confirm: 'Confirmar autenticador',
      recoveryTitle: 'Tus códigos de recuperación',
      recoveryOnce:
        'Cada código te deja entrar una vez si pierdes el teléfono. Anótalos o guárdalos en un lugar seguro: esta página solo los muestra ahora.',
      recoveryUnknown:
        'No pudimos saber si tu autenticador quedó activado. Si lo está, estos son sus códigos de recuperación, así que guárdalos. La lista de seguridad al principio de esta página muestra si está activo. Si muestra que está desactivado, estos códigos no sirven: contacta con Soporte con las referencias de arriba.',
      recoverySaved: 'Los he guardado',
      recoveryCheck: 'Anoté estos códigos o los guardé en un lugar seguro',
      confirmationAccepted:
        'El servicio aceptó la confirmación original del autenticador. Guarda los códigos de recuperación antes de salir.',
      newSetup: 'Revisar una nueva configuración',
      globalBody:
        'Cierra todas las sesiones actuales de esta cuenta, incluido este navegador. Las solicitudes anteriores sin confirmar siguen siendo independientes.',
      globalReview: 'Revisar cierre de todas las sesiones',
      globalTitle: '¿Cerrar todas las sesiones?',
      globalConsequence:
        'Esto cierra las sesiones activas de la cuenta revisada. Las claves de acceso y la configuración del autenticador son independientes.',
      logout: 'Cerrar todas las sesiones',
      unknown: 'No se recibió confirmación',
      unknownBody: 'La acción original se envió y su resultado sigue siendo desconocido. No repitas esta acción.',
      logoutUnknownBody:
        'Se envió el cierre de todas las sesiones y su resultado sigue siendo desconocido. Volver a cerrar todas las sesiones es seguro: termina las mismas sesiones, y un cierre confirmado borra este aviso.',
      lookup:
        'Una lista o un estado actual no pueden confirmar esta solicitud original. Estas referencias seguirán disponibles cuando vuelvas.',
      preparationUnknown: 'No se recibió el resultado de la configuración',
      optionsBoundary:
        'Se solicitó la preparación, pero no se envió ningún registro de credencial de cuenta. Añadir otra clave es una elección independiente; la solicitud anterior sigue sin confirmar.',
      setupBoundary:
        'Se solicitó la configuración, pero no se envió ninguna confirmación del autenticador. Una nueva configuración reemplaza la pendiente; la solicitud anterior sigue sin confirmar.',
      support: 'Contactar con Soporte',
      options: 'Preparación de clave de acceso',
      register: 'Registro de clave de acceso',
      removeKind: 'Eliminación de clave de acceso',
      setup: 'Configuración del autenticador',
      confirmKind: 'Confirmación del autenticador',
      logoutKind: 'Cierre de todas las sesiones',
      sent: 'Enviando la acción original',
      receipt: 'Resultado de la acción de seguridad',
      registered: 'El servicio registró la credencial original del navegador.',
      removed: 'El servicio eliminó la credencial revisada.',
      notRemoved:
        'No se eliminó ninguna credencial. Puede no existir o estar fuera de esta cuenta. Esto no recupera una solicitud anterior desconocida.',
      signedOut: {
        one: 'El servicio cerró {count} sesión activa de la cuenta original.',
        other: 'El servicio cerró {count} sesiones activas de la cuenta original.',
      },
      changed: 'La cuenta, sesión o revisión original cambió. No se envió ninguna otra acción de seguridad.',
      keyChanged: 'La clave de acceso cambió o ya no está en la lista. No se eliminó nada. Actualiza y revisa de nuevo.',
      setupChanged:
        'Otra configuración reemplazó esta configuración original. Su clave anterior está oculta. Revisa una nueva configuración para continuar.',
      storage:
        'La solicitud original no se puede guardar o leer con seguridad en este dispositivo. No se envía ninguna acción de seguridad nueva.',
      guardRetained: 'Resultado recibido; registro del navegador conservado',
      guardBody:
        'Se recibió un resultado conocido, pero el registro que guardó este navegador no se pudo borrar con seguridad. Contacta con soporte antes de otra acción de este grupo.',
      another: 'Otra pestaña está preparando o enviando una acción de seguridad para esta cuenta. Aquí no se envió nada.',
      locks: 'La coordinación segura entre pestañas no está disponible. No se envió ninguna acción de seguridad.',
      unsupported:
        'Este navegador no puede crear una clave de acceso aquí, así que no se añadió nada a tu cuenta. Usa una app de autenticación, o abre esta página en una versión reciente de Chrome, Safari o Firefox.',
      cancelled: 'Se canceló la nueva clave de acceso, así que tu cuenta no cambió. Pulsa Añadir clave de acceso para intentarlo de nuevo.',
      ceremonyFailed:
        'Tu dispositivo no pudo crear la clave de acceso, así que no se añadió nada a tu cuenta. Pulsa Añadir clave de acceso para intentarlo de nuevo, o usa una app de autenticación.',
      useAuthenticator: 'Usar una app de autenticación',
      setupBack: 'Volver',
      setupCodeWrong: 'Ese código no coincide. Mira tu app de autenticación e introduce el código que muestra ahora.',
      setupOn: 'Tu app de autenticación está activada. Guarda tus códigos de recuperación antes de continuar.',
      setupUnknown:
        'No pudimos saber si tu app de autenticación se activó. Si se activó, estos son sus códigos de recuperación, así que guárdalos. Lo comprobamos de nuevo cuando continúes.',
      setupNextCode: 'Cuando se te pida un código, espera a que tu app muestre uno nuevo. El que acabas de usar solo sirve una vez.',
      blockedSessions:
        'El cierre de todas las sesiones no está confirmado. Las revocaciones siguen bloqueadas; la lista activa se puede consultar.',
      inspectSessions: 'Actualizar consulta de sesiones',
    },
    fr: {
      title: 'Sécurité',
      description: 'Clés d’accès, configuration de l’authentificateur et sessions ouvertes.',
      passkeys: 'Clés d’accès',
      stepUpBody:
        'Ce changement demande d’abord votre deuxième étape. Confirmez que c’est bien vous avec le code de votre authentificateur ou une clé d’accès, et le changement continue.',
      stepUpConfirm: 'Confirmer que c’est vous',
      stepUpChanged: 'Cette page a changé pendant votre confirmation. Fermez ceci et réessayez le changement.',
      stepUpWhy: 'Cela change votre façon de vous connecter, nous vérifions donc d’abord que c’est bien vous.',
      add: 'Ajouter une clé d’accès',
      addBody:
        'Appuyez sur Ajouter une clé d’accès : votre appareil vous demande de confirmer avec votre empreinte, votre visage, le verrouillage de l’écran ou une clé de sécurité. Une fois confirmée, la clé est ajoutée à votre compte.',
      empty: 'Aucune clé d’accès reçue',
      emptyBody: 'Ajoutez une clé pour vous connecter avec votre appareil ou votre clé de sécurité.',
      window: 'Jusqu’à {limit} clés d’accès sont affichées.',
      maximum: 'Jusqu’à 200 clés d’accès sont affichées ; les plus anciennes ne sont pas listées.',
      refresh: 'Actualiser les clés d’accès',
      expand: 'Afficher plus',
      added: 'Ajoutée le {time}',
      reviewRemoval: 'Examiner la suppression',
      reviewCredential: 'Examiner la suppression de l’identifiant {id}',
      removeTitle: 'Supprimer cette clé d’accès ?',
      removeBody:
        'Si c’est votre seule clé d’accès, la supprimer vous déconnecte partout, y compris sur cet appareil, et révoque vos clés API. Si vous en avez une autre, vous restez connecté.',
      remove: 'Supprimer la clé d’accès',
      owner: 'Compte',
      credential: 'Identifiant examiné',
      request: 'Demande initiale',
      authenticator: 'Application d’authentification',
      authenticatorBody: 'Configurez une application d’authentification et conservez vos codes de récupération en lieu sûr.',
      statusBoundary: 'L’état n’est pas disponible ici. Le service vérifie votre compte au démarrage de la configuration.',
      memory:
        'Votre clé et vos codes de récupération sont affichés uniquement dans la vue qui les a reçus. Quitter ce contexte les supprime de cette vue.',
      start: 'Démarrer la configuration',
      startReview: 'Examiner la configuration',
      replacement:
        'Une nouvelle configuration remplace toute configuration en attente pour ce compte. Elle ne résout pas une confirmation au résultat inconnu.',
      continue: 'Continuer cette configuration',
      setupReady: 'La configuration de l’authentificateur est prête. La confirmation reste nécessaire.',
      setupBody:
        'Scannez le code QR avec votre application d’authentification, ou ajoutez la clé à la main, puis saisissez son code actuel à six chiffres.',
      qrLabel: 'Code QR pour votre application d’authentification',
      qrFailed: 'Le code QR n’a pas pu être dessiné. Affichez la clé de configuration et ajoutez-la à la main dans votre application.',
      setupKey: 'Clé de configuration de l’authentificateur',
      showKey: 'Afficher la clé de configuration',
      hideKey: 'Masquer la clé de configuration',
      uri: 'URI de configuration',
      code: 'Code de l’authentificateur à six chiffres',
      confirm: 'Confirmer l’authentificateur',
      recoveryTitle: 'Vos codes de récupération',
      recoveryOnce:
        'Chaque code vous permet de vous connecter une fois si vous perdez votre téléphone. Notez-les ou gardez-les en lieu sûr : cette page ne les montre que maintenant.',
      recoveryUnknown:
        'Nous n’avons pas pu savoir si votre authentificateur a été activé. S’il l’est, voici ses codes de récupération : gardez-les. La liste de sécurité en haut de cette page indique s’il est actif. S’il est indiqué comme désactivé, ces codes ne servent à rien : contactez l’assistance avec les références ci-dessus.',
      recoverySaved: 'Je les ai enregistrés',
      recoveryCheck: 'J’ai noté ces codes ou je les ai gardés en lieu sûr',
      confirmationAccepted:
        'Le service a accepté la confirmation initiale de l’authentificateur. Enregistrez vos codes de récupération avant de quitter cette vue.',
      newSetup: 'Examiner une nouvelle configuration',
      globalBody:
        'Fermez toutes les sessions actuelles de ce compte, y compris ce navigateur. Les demandes précédentes non confirmées restent distinctes.',
      globalReview: 'Examiner la déconnexion générale',
      globalTitle: 'Se déconnecter partout ?',
      globalConsequence:
        'Cela ferme les sessions actives du compte examiné. Les clés d’accès et la configuration de l’authentificateur sont distinctes.',
      logout: 'Se déconnecter partout',
      unknown: 'Confirmation non reçue',
      unknownBody: 'L’action initiale a été envoyée et son résultat reste inconnu. Ne la répétez pas.',
      logoutUnknownBody:
        'La déconnexion partout a été envoyée et son résultat reste inconnu. Se déconnecter partout à nouveau est sans risque : cela ferme les mêmes sessions, et une déconnexion confirmée efface cet avis.',
      lookup:
        'Une liste ou un état actuel ne peut pas confirmer cette demande initiale. Ces références restent disponibles à votre retour.',
      preparationUnknown: 'Résultat de la configuration non reçu',
      optionsBoundary:
        'La préparation a été demandée, mais aucun enregistrement de clé de compte n’a été envoyé. Ajouter une clé est un choix distinct ; la demande précédente reste non confirmée.',
      setupBoundary:
        'La configuration a été demandée, mais aucune confirmation n’a été envoyée. Une nouvelle configuration remplace celle en attente ; la demande précédente reste non confirmée.',
      support: 'Contacter l’assistance',
      options: 'Préparation de clé d’accès',
      register: 'Enregistrement de clé d’accès',
      removeKind: 'Suppression de clé d’accès',
      setup: 'Configuration de l’authentificateur',
      confirmKind: 'Confirmation de l’authentificateur',
      logoutKind: 'Déconnexion générale',
      sent: 'Envoi de l’action initiale',
      receipt: 'Résultat de l’action de sécurité',
      registered: 'Le service a enregistré l’identifiant initial du navigateur.',
      removed: 'Le service a supprimé l’identifiant examiné.',
      notRemoved:
        'Aucun identifiant n’a été supprimé. Il peut être absent ou hors de ce compte. Cela ne résout pas une demande précédente au résultat inconnu.',
      signedOut: {
        one: 'Le service a fermé {count} session active du compte initial.',
        other: 'Le service a fermé {count} sessions actives du compte initial.',
      },
      changed: 'Le compte, la session ou l’examen initial a changé. Aucune autre action de sécurité n’a été envoyée.',
      keyChanged: 'La clé d’accès a changé ou n’est plus dans la liste. Rien n’a été supprimé. Actualisez puis examinez de nouveau.',
      setupChanged:
        'Une autre configuration a remplacé la configuration initiale. Son ancienne clé est masquée. Examinez une nouvelle configuration pour continuer.',
      storage:
        'La demande initiale ne peut pas être enregistrée ou lue de façon sûre sur cet appareil. Aucune nouvelle action de sécurité n’est envoyée.',
      guardRetained: 'Résultat reçu ; trace du navigateur conservée',
      guardBody:
        'Un résultat connu a été reçu, mais la trace enregistrée par ce navigateur n’a pas pu être effacée en sécurité. Contactez l’assistance avant une autre action de ce groupe.',
      another: 'Un autre onglet prépare ou envoie une action de sécurité pour ce compte. Rien n’a été envoyé ici.',
      locks: 'La coordination sûre entre onglets est indisponible. Aucune action de sécurité n’a été envoyée.',
      unsupported:
        'Ce navigateur ne peut pas créer de clé d’accès ici : rien n’a été ajouté à votre compte. Utilisez une application d’authentification, ou ouvrez cette page dans une version récente de Chrome, Safari ou Firefox.',
      cancelled:
        'L’ajout de la clé d’accès a été annulé : rien n’a changé sur votre compte. Appuyez sur Ajouter une clé d’accès pour réessayer.',
      ceremonyFailed:
        'Votre appareil n’a pas pu créer la clé d’accès : rien n’a été ajouté à votre compte. Appuyez sur Ajouter une clé d’accès pour réessayer, ou utilisez une application d’authentification.',
      useAuthenticator: 'Utiliser une application d’authentification',
      setupBack: 'Retour',
      setupCodeWrong: 'Ce code ne correspond pas. Regardez votre application d’authentification et saisissez le code affiché maintenant.',
      setupOn: 'Votre application d’authentification est activée. Enregistrez vos codes de récupération avant de continuer.',
      setupUnknown:
        'Nous n’avons pas pu savoir si votre application d’authentification a été activée. Si c’est le cas, voici ses codes de récupération : gardez-les. Nous vérifions à nouveau quand vous continuez.',
      setupNextCode:
        'Quand un code vous sera demandé, attendez que votre application en affiche un nouveau. Celui que vous venez d’utiliser ne sert qu’une fois.',
      blockedSessions:
        'La déconnexion générale n’est pas confirmée. Les révocations restent bloquées ; la liste active peut être consultée.',
      inspectSessions: 'Actualiser la consultation des sessions',
    },
  },
);
