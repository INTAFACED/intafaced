import { useState, type ReactNode } from 'react';
import {
  CodeField,
  Fail,
  Icon,
  Key,
  Matrix,
  Panel,
  PFoot,
  PLine,
  Row,
  Seg,
  Sheet,
  Skel,
  StatusWord,
  TextField,
  type IconName,
  type MatrixCell,
} from '@intafaced/ui/app';
import { ServiceOffNotice } from '../../../shared/service-off';
import { useSession } from '../../session';
import { cellKind } from './CategoryGrid';
import { centreCopy } from './centre-copy';
import {
  CATEGORY_CHANNELS,
  CATEGORY_IDS,
  pushKey,
  registerTarget,
  verifyTarget,
  type CategoryChannel,
  type CategoryId,
} from './notify-api';
import {
  addressProblem,
  channelState,
  isSixDigits,
  OUT_OF_APP,
  registerNote,
  verifyNote,
  type OutOfApp,
  type RegisterNote,
  type VerifyNote,
} from './prefs';
import { askPermission, deviceAddress, readPermission, type DevicePermission, browserHost } from './push-device';
import type { useCentre } from './use-centre';
import { useCategoryPrefs, type CategoryWrite } from './use-category-prefs';

type Centre = ReturnType<typeof useCentre>;
export type AddressChannel = Exclude<OutOfApp, 'push'>;

const TITLE = { email: 'channelEmail', push: 'channelPush', sms: 'channelSms' } as const;
const ICON: Record<OutOfApp, IconName> = { email: 'mail', push: 'mobile', sms: 'phone' };
const PERMISSION = {
  unsupported: 'pushUnsupported',
  default: 'pushStateAsk',
  granted: 'pushStateAllowed',
  denied: 'pushStateDenied',
} as const satisfies Record<DevicePermission, string>;
const CATEGORY = {
  security: 'catSecurity',
  orders: 'catOrders',
  price_alerts: 'catPriceAlerts',
  promotions: 'catPromotions',
  news: 'catNews',
  status: 'catStatus',
} as const satisfies Record<CategoryId, string>;
const CHANNEL = {
  in_app: ['shortInbox', 'channelInbox'],
  email: ['shortEmail', 'channelEmail'],
  push: ['shortPush', 'channelPush'],
  sms: ['shortSms', 'channelSms'],
} as const satisfies Record<CategoryChannel, readonly [string, string]>;
const CELL_REASON = { notConnected: 'cellNotConnected', platformOff: 'cellPlatformOff' } as const;

type AllowStep = 'idle' | 'working' | 'denied' | 'unsupported' | 'dismissed' | 'noGateway' | 'failed' | RegisterNote;
export type Allow = { permission: DevicePermission; step: AllowStep; press: () => void };

export const offersAllow = (allow: Allow): boolean => allow.permission !== 'granted' || allow.step !== 'idle';

export function useAllowDevice(onChanged: () => void): Allow {
  const { api } = useSession();
  const [asked, setAsked] = useState<DevicePermission | null>(null);
  const [step, setStep] = useState<AllowStep>('idle');
  const permission = asked ?? readPermission(browserHost());
  async function run(): Promise<AllowStep> {
    const answer = await askPermission(browserHost());
    setAsked(answer);
    if (answer === 'denied') return 'denied';
    if (answer === 'unsupported') return 'unsupported';
    if (answer !== 'granted') return 'dismissed';
    const key = await pushKey(api);
    if (!key.ok) return 'failed';
    if (key.data.publicKey === null) return 'noGateway';
    const result = await registerTarget(api, 'push', await deviceAddress(browserHost(), key.data.publicKey), 'en');
    onChanged();
    return result.ok ? registerNote(result.data.status) : 'sendFailed';
  }
  return {
    permission,
    step,
    press: () => {
      if (step === 'working') return;
      setStep('working');
      void run().then(setStep, () => setStep('failed'));
    },
  };
}

export function AllowDevice({ allow }: { allow: Allow }) {
  const copy = centreCopy.useCopy();
  const { permission, step, press } = allow;
  const words: ReactNode =
    step === 'denied' ? (
      copy.t('pushDeniedHow')
    ) : step === 'unsupported' ? (
      copy.t('pushUnsupported')
    ) : step === 'dismissed' ? (
      copy.t('pushDismissed')
    ) : step === 'noGateway' ? (
      <ServiceOffNotice code="vendor.push" action={copy.t('pushRegisterAction')} />
    ) : step === 'failed' ? (
      copy.t('pushSubscribeFailed')
    ) : step === 'codeSent' ? (
      copy.t('pushCodeSent')
    ) : step === 'sendRefused' || step === 'sendFailed' ? (
      copy.t(step)
    ) : null;
  if (permission === 'granted' && words === null) return null;
  return (
    <span className="nf-allow">
      {permission !== 'granted' && (
        <Key variant="grey" aria-disabled={step === 'working' || undefined} onPress={press}>
          <Icon name="bell" small />
          {copy.t('pushAllow')}
        </Key>
      )}
      {words !== null && <p role="status">{words}</p>}
    </span>
  );
}

export function WaysPanel({
  centre,
  allow,
  onAddress,
}: {
  centre: Centre;
  allow: Allow;
  onAddress: (channel: AddressChannel, step: 'address' | 'code') => void;
}) {
  const copy = centreCopy.useCopy();
  const { load, reload } = centre;
  return (
    <Panel surface="ledger" title={copy.t('waysTitle')}>
      {load.status === 'loading' ? (
        <Skel rows={4} label={copy.t('waysTitle')} />
      ) : load.status === 'failed' ? (
        <Fail
          name={copy.t('loadFailed')}
          action={
            <Key variant="quiet" onPress={reload}>
              {copy.t('tryAgain')}
            </Key>
          }
        />
      ) : (
        <>
          <ul className="app-rows">
            <li>
              <Row lead={<Icon name="bell" small />} name={copy.t('channelInbox')} sub={copy.t('inboxState')} />
            </li>
            {OUT_OF_APP.map((channel) => {
              const view = load.channels[channel];
              const state = channelState(channel, view.facts);
              const sub =
                channel === 'push' ? (
                  <span data-testid="nf-push__state">{copy.t(PERMISSION[allow.permission])}</span>
                ) : state === 'platformOff' || state === 'noTarget' ? (
                  copy.t(state === 'platformOff' ? 'statePlatformOff' : channel === 'sms' ? 'stateNoNumber' : 'stateNoTarget')
                ) : (
                  copy.t('addressLine', { address: view.address ?? '', state: copy.t(view.verifiedAt ? 'confirmed' : 'notConfirmed') })
                );
              const end =
                state === 'on' ? (
                  <StatusWord tone="done">{copy.t('stateOnShort')}</StatusWord>
                ) : state === 'muted' ? (
                  <StatusWord>{copy.t('statePausedShort')}</StatusWord>
                ) : channel !== 'push' && (state === 'noTarget' || state === 'unverified') ? (
                  <Key variant="quiet" onPress={() => onAddress(channel, state === 'noTarget' ? 'address' : 'code')}>
                    {copy.t(state !== 'noTarget' ? 'confirmAddress' : channel === 'sms' ? 'addNumber' : 'addAddress')}
                  </Key>
                ) : null;
              return (
                <li key={channel}>
                  <Row
                    lead={<Icon name={ICON[channel]} small />}
                    name={copy.t(TITLE[channel])}
                    sub={sub}
                    trailing={end ? <span className="app-row__end">{end}</span> : undefined}
                  />
                </li>
              );
            })}
          </ul>
          {offersAllow(allow) ? (
            <PFoot>
              <AllowDevice allow={allow} />
            </PFoot>
          ) : null}
        </>
      )}
    </Panel>
  );
}

export function CategoryPanel({ centre }: { centre: Centre }) {
  const copy = centreCopy.useCopy();
  const ways = centre.load.status === 'ready' ? centre.load.channels : null;
  const { load, reload, set } = useCategoryPrefs();
  const [notice, setNotice] = useState<CategoryWrite | null>(null);
  return (
    <Panel surface="ledger" title={copy.t('catTitle')}>
      {load.status === 'loading' ? (
        <Skel rows={6} label={copy.t('catTitle')} />
      ) : load.status === 'failed' ? (
        <Fail
          name={copy.t('catLoadFailed')}
          action={
            <Key variant="quiet" onPress={reload}>
              {copy.t('tryAgain')}
            </Key>
          }
        />
      ) : (
        <>
          <Matrix
            label={copy.t('catTitle')}
            rowHead={copy.t('tableTopic')}
            channels={CATEGORY_CHANNELS.map((id) => ({ id, label: copy.t(CHANNEL[id][0]), name: copy.t(CHANNEL[id][1]) }))}
            rows={CATEGORY_IDS.map((category) => ({
              id: category,
              label: copy.t(CATEGORY[category]),
              cells: Object.fromEntries(
                CATEGORY_CHANNELS.map((channel): [string, MatrixCell] => {
                  const row = load.rows.find((r) => r.category === category && r.channel === channel);
                  if (!row) return [channel, 'none'];
                  const kind = cellKind(row);
                  if (kind === 'notConnected' || kind === 'platformOff') return [channel, { off: copy.t(CELL_REASON[kind]) }];
                  if (channel !== 'in_app' && ways && !setUp(channel, ways[channel].facts))
                    return [channel, { off: copy.t('cellNotSetUp') }];
                  return [channel, { on: row.enabled, locked: kind === 'locked' }];
                }),
              ),
            }))}
            onChange={(category, channel, enabled) => void set(category as CategoryId, channel as CategoryChannel, enabled).then(setNotice)}
          />
          <PLine ruled>{copy.t('securityStays')}</PLine>
          {notice ? (
            <PLine>
              <span role="status">{copy.t(notice === 'saved' ? 'saved' : notice === 'locked' ? 'catLockedWrite' : 'saveFailed')}</span>
            </PLine>
          ) : null}
        </>
      )}
    </Panel>
  );
}

const setUp = (channel: OutOfApp, facts: Parameters<typeof channelState>[1]): boolean => {
  const state = channelState(channel, facts);
  return state === 'on' || state === 'muted';
};

type SheetNote = RegisterNote | VerifyNote | 'actionFailed';

export function AddressSheet({
  first,
  step: firstStep,
  onClose,
  onChanged,
}: {
  first: AddressChannel;
  step: 'address' | 'code';
  onClose: () => void;
  onChanged: () => void;
}) {
  const copy = centreCopy.useCopy();
  const { api } = useSession();
  const [channel, setChannel] = useState<AddressChannel>(first);
  const [step, setStep] = useState(firstStep);
  const [address, setAddress] = useState('');
  const [code, setCode] = useState('');
  const [bad, setBad] = useState<'address' | 'code' | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<SheetNote | null>(null);
  async function guard(run: () => Promise<SheetNote>) {
    setBusy(true);
    setNote(null);
    try {
      setNote(await run());
    } finally {
      setBusy(false);
    }
  }
  const send = () => {
    if (busy) return;
    if (addressProblem(channel, address)) return setBad('address');
    void guard(async () => {
      const result = await registerTarget(api, channel, address.trim(), 'en');
      if (!result.ok) return 'actionFailed';
      onChanged();
      if (result.data.status === 'sent') setStep('code');
      return registerNote(result.data.status);
    });
  };
  const confirm = () => {
    if (busy) return;
    if (!isSixDigits(code)) return setBad('code');
    void guard(async () => {
      const result = await verifyTarget(api, channel, code.trim());
      if (!result.ok) return 'actionFailed';
      onChanged();
      return verifyNote(result.data);
    });
  };
  return (
    <Sheet
      title={copy.t('addressTitle')}
      onClose={onClose}
      foot={
        <>
          <Key variant={step === 'address' ? 'lime' : 'grey'} aria-disabled={busy || undefined} onPress={send}>
            {copy.t('sendCode')}
          </Key>{' '}
          {step === 'code' && (
            <Key variant="lime" aria-disabled={busy || note === 'verifiedNow' || undefined} onPress={confirm}>
              {copy.t('confirmCode')}
            </Key>
          )}
        </>
      }
    >
      <Seg
        inPage
        pressed
        label={copy.t('addressChannel')}
        chosen={channel}
        onChoose={(next) => {
          setChannel(next);
          setStep('address');
          setBad(null);
          setNote(null);
        }}
        options={[
          { id: 'email', label: copy.t('channelEmail') },
          { id: 'sms', label: copy.t('channelSms') },
        ]}
      />
      <TextField
        label={copy.t(channel === 'email' ? 'addressEmailLabel' : 'addressSmsLabel')}
        type={channel === 'email' ? 'email' : 'tel'}
        autoComplete={channel === 'email' ? 'email' : 'tel'}
        maxLength={channel === 'email' ? 320 : 16}
        value={address}
        bad={bad === 'address'}
        aria-invalid={bad === 'address' || undefined}
        hint={
          bad === 'address'
            ? copy.t(channel === 'email' ? 'invalidEmail' : 'invalidSms')
            : channel === 'sms'
              ? copy.t('addressSmsHint')
              : copy.t('replaceWarning')
        }
        onChange={(event) => {
          setAddress(event.target.value);
          setBad(null);
        }}
      />
      {step === 'code' && (
        <CodeField
          label={copy.t('codeLabel')}
          formName="code"
          autoComplete="one-time-code"
          maxLength={6}
          value={code}
          bad={bad === 'code'}
          onChange={(event) => {
            setCode(event.target.value);
            setBad(null);
          }}
        />
      )}
      {bad === 'code' && <p role="alert">{copy.t('invalidCode')}</p>}
      {note && <p role="status">{copy.t(note)}</p>}
      <p className="app-label app-t2">{copy.t('onlyConfirmed')}</p>
    </Sheet>
  );
}
