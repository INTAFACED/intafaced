import { useCallback, useRef, useState } from 'react';
import {
  kycSelfieHandoffCheckSchema,
  type KycSelfie,
  type KycSelfieHandoff,
  type KycSelfieHandoffCheck,
  type KycSelfieRead,
} from '@intafaced/contracts/identity-kyc-selfie';
import type { ApiResult } from '../../shared/api';
import { base64Of, kib } from '../../shared/file-base64';
import { useSession } from '../session';
import { held, useResource } from '../../shared/resource';
import { useStreamRelease } from '../../shared/media-stream';
import { encodeQr, Key, PFoot } from '@intafaced/ui/app';
import { Failure, Loading } from './kit-parts';
import { verificationSelfieCopy as copy } from './verification-selfie-copy';
import {
  IDENTITY_KYC_SELFIE_READ,
  IDENTITY_KYC_SELFIE_SUBMIT,
  IDENTITY_KYC_SELFIE_HANDOFF_START,
  IDENTITY_KYC_SELFIE_HANDOFF_CHECK,
} from '@intafaced/contracts/identity-kyc-procedures';
import { callAs } from '../../shared/api';
import { usePreferences } from '../../shared/preferences';
import { dates } from '../../data';
import { useInterval, useTimeout, useEventListener } from '../../shared/outside';

type Refusal = Extract<ApiResult<unknown>, { ok: false }>;
type Problem = { kind: 'copy'; text: string } | { kind: 'failure'; result: Refusal; retry?: () => void };
type LinkState = 'open' | 'done' | 'used' | 'expired' | 'unknown' | 'broken';
const statusKey = { provided: 'statusProvided', accepted: 'statusAccepted', rejected: 'statusRejected' } as const;
const viaKey = { this_device: 'viaThisDevice', handoff: 'viaHandoff' } as const;
const linkKey = {
  open: 'handoffOpen',
  done: 'handoffDone',
  used: 'handoffUsed',
  expired: 'handoffExpired',
  unknown: 'handoffUnknown',
  broken: 'handoffBroken',
} as const;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const PHONE_POLL_MS = 4000;

function handoffFromUrl(): { token: string | null; broken: boolean } {
  const raw = new URLSearchParams(window.location.search).get('handoff');
  if (raw === null) return { token: null, broken: false };
  return TOKEN.test(raw) ? { token: raw, broken: false } : { token: null, broken: true };
}

function qrSvgData(value: string): { d: string; size: number } | null {
  try {
    const modules = encodeQr(value, 'M');
    const border = 4;
    const parts: string[] = [];
    modules.forEach((row, y) => {
      let x = 0;
      while (x < row.length) {
        if (!row[x]) {
          x++;
          continue;
        }
        let end = x;
        while (end < row.length && row[end]) end++;
        parts.push(`M${x + border},${y + border}h${end - x}v1h${x - end}z`);
        x = end;
      }
    });
    return { d: parts.join(''), size: modules.length + border * 2 };
  } catch {
    return null;
  }
}

function PhoneCode({ value, label, failed }: { value: string; label: string; failed: string }) {
  const qr = qrSvgData(value);
  if (!qr) return <p className="app-label app-t2">{failed}</p>;
  return (
    <div className="app-qr">
      <svg viewBox={`0 0 ${qr.size} ${qr.size}`} role="img" aria-label={label} data-testid="verification__selfie-qr">
        <path d={qr.d} fill="currentColor" />
      </svg>
    </div>
  );
}

const FRAME_TYPES = ['image/jpeg', 'image/webp', 'image/png'] as const;
const FRAME_STEPS = [
  { scale: 1, quality: 0.85 },
  { scale: 1, quality: 0.7 },
  { scale: 0.75, quality: 0.7 },
  { scale: 0.5, quality: 0.7 },
  { scale: 0.5, quality: 0.5 },
] as const;

function frameType(contentTypes: readonly string[]): string | null {
  return FRAME_TYPES.find((type) => contentTypes.includes(type)) ?? null;
}

async function grab(video: HTMLVideoElement, type: string, maxBytes: number): Promise<Blob | null> {
  if (!video.videoWidth || !video.videoHeight) return null;
  let frame: Blob | null = null;
  for (const step of FRAME_STEPS) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(video.videoWidth * step.scale);
    canvas.height = Math.round(video.videoHeight * step.scale);
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    frame = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, step.quality));
    if (!frame || frame.type !== type) return null;
    if (frame.size <= maxBytes) return frame;
  }
  return frame;
}

export function VerificationSelfie({
  recordsKey,
  disabled,
  inSheet = false,
}: {
  recordsKey: string;
  disabled: boolean;
  inSheet?: boolean;
}) {
  const { api, userId } = useSession();
  const { t, Copy } = copy.useCopy();
  const { timeZone } = usePreferences();
  const { resource, reload } = useResource(
    (signal) => api.call(IDENTITY_KYC_SELFIE_READ, undefined, { signal }),
    `verification-selfie:${userId}:${recordsKey}`,
  );
  const [opened] = useState(handoffFromUrl);
  const token = opened.token;
  const [link, setLink] = useState<LinkState | null>(opened.broken ? 'broken' : null);
  const [before, setBefore] = useState<string | null>(null);
  const [linkExpired, setLinkExpired] = useState(false);
  const [handoff, setHandoff] = useState<(KycSelfieHandoff & { until: number }) | null>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [sent, setSent] = useState<KycSelfie | null>(null);
  const video = useRef<HTMLVideoElement | null>(null);
  const preview = useCallback(
    (element: HTMLVideoElement | null) => {
      video.current = element;
      if (element && stream && element.srcObject !== stream) element.srcObject = stream;
    },
    [stream],
  );
  const last = useRef<KycSelfieRead | null>(null);
  if (resource.status === 'ready') last.current = resource.data;

  const check = useResource(
    (signal) =>
      token
        ? callAs(api, IDENTITY_KYC_SELFIE_HANDOFF_CHECK, { token }, kycSelfieHandoffCheckSchema, { signal })
        : held<KycSelfieHandoffCheck>(),
    `verification-selfie-handoff:${userId}:${token}`,
  );
  const [seenCheck, setSeenCheck] = useState<typeof check.resource | null>(null);
  if (check.resource.status !== 'loading' && check.resource !== seenCheck) {
    setSeenCheck(check.resource);
    if (check.resource.status === 'ready') {
      setProblem(null);
      setLink(check.resource.data.state);
    } else if (check.resource.failure.code === 'kyc.handoff_unknown') setLink('unknown');
    else setProblem({ kind: 'failure', result: check.resource.failure, retry: check.reload });
  }

  const linkLive = handoff !== null && !linkExpired;
  useInterval(reload, linkLive ? PHONE_POLL_MS : null);
  useTimeout(() => setLinkExpired(true), handoff && linkLive ? Math.max(0, handoff.until - Date.now()) : null, handoff);
  const back = () => {
    if (linkLive && document.visibilityState === 'visible') reload();
  };
  useEventListener(document, 'visibilitychange', back);
  useEventListener(window, 'focus', back);

  useStreamRelease(stream);

  const data = resource.status === 'ready' ? resource.data : last.current;
  const caps = data?.uploadCaps ?? null;
  const viaLink = token !== null && link === 'open';
  const linkRefused = link !== null && link !== 'open' && link !== 'done';
  const fromPhone = handoff && data?.latest && data.latest.id !== before && data.latest.via === 'handoff' ? data.latest : null;

  if (fromPhone) {
    setHandoff(null);
    setStream(null);
    setSent(fromPhone);
  }

  const refused = (result: Refusal) => {
    setStream(null);
    switch (result.code) {
      case 'kyc.handoff_used':
        return setLink('used');
      case 'kyc.handoff_expired':
        return setLink('expired');
      case 'kyc.handoff_unknown':
        return setLink('unknown');
      case 'kyc.handoff_unset':
        return setProblem({ kind: 'copy', text: t('handoffUnset') });
      case 'kyc.upload_caps_unset':
        return setProblem({ kind: 'copy', text: t('capsUnset') });
      case 'kyc.upload_type':
      case 'kyc.selfie_type':
        return setProblem({ kind: 'copy', text: t('wrongType', { types: caps?.contentTypes.join(', ') ?? '' }) });
      case 'kyc.upload_too_large':
        return setProblem({ kind: 'copy', text: caps ? t('overCap', { kib: String(kib(caps.maxBytes)) }) : t('capsUnset') });
      default:
        return setProblem({ kind: 'failure', result });
    }
  };

  const openCamera = async () => {
    setProblem(null);
    try {
      setStream(await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false }));
    } catch {
      setProblem({ kind: 'copy', text: t('cameraRefused') });
    }
  };

  const take = async () => {
    if (!video.current || !caps) return;
    setBusy(true);
    setProblem(null);
    try {
      const type = frameType(caps.contentTypes);
      if (!type) return setProblem({ kind: 'copy', text: t('wrongType', { types: caps.contentTypes.join(', ') }) });
      const frame = await grab(video.current, type, caps.maxBytes);
      if (!frame) return setProblem({ kind: 'copy', text: t('cameraRefused') });
      if (frame.size > caps.maxBytes)
        return setProblem({ kind: 'copy', text: t('tooLarge', { size: String(kib(frame.size)), kib: String(kib(caps.maxBytes)) }) });
      const bytesBase64 = await base64Of(frame);
      const answer = await api.call(IDENTITY_KYC_SELFIE_SUBMIT, {
        contentType: type,
        bytesBase64,
        ...(viaLink && token ? { handoff: token } : {}),
      });
      if (!answer.ok) return refused(answer);
      setSent(answer.data);
      setStream(null);
      if (viaLink) setLink('done');
      reload();
    } finally {
      setBusy(false);
    }
  };

  const startHandoff = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const answer = await api.call(IDENTITY_KYC_SELFIE_HANDOFF_START, undefined);
      if (!answer.ok) return refused(answer);
      const lifetime = data?.handoffTtlSeconds ? data.handoffTtlSeconds * 1000 : Date.parse(answer.data.expiresAt) - Date.now();
      setBefore(data?.latest?.id ?? null);
      setSent(null);
      setLinkExpired(false);
      setHandoff({ ...answer.data, until: Date.now() + lifetime });
    } finally {
      setBusy(false);
    }
  };

  const body = () => {
    if (resource.status === 'failed')
      return (
        <>
          <h3>
            <Copy k="failedTitle" />
          </h3>
          <Failure result={resource.failure} retry={reload} />
        </>
      );
    if (!data) return <Loading />;
    const { latest, liveness, handoffTtlSeconds } = data;
    const phoneLink = handoff ? `${window.location.origin}/verification?handoff=${handoff.token}` : null;
    return (
      <div className="app-stack app-stack--col">
        <p data-testid="verification__selfie-manual" data-face-check={data.faceCheck}>
          <Copy k="manual" />
        </p>
        <p className="app-label app-t2" data-testid="verification__selfie-liveness">
          {liveness.recheckFor ? <Copy k="livenessFor" params={{ actions: liveness.recheckFor.join(', ') }} /> : <Copy k="livenessNone" />}
        </p>
        {latest && (
          <p data-testid="verification__selfie-latest" data-status={latest.status} data-via={latest.via}>
            <Copy k="latest" params={{ status: t(statusKey[latest.status]), via: t(viaKey[latest.via]) }} />
          </p>
        )}
        {link !== null && (
          <p role={linkRefused ? 'alert' : undefined} data-testid="verification__selfie-handoff" data-state={link}>
            <Copy k={linkKey[link]} />
          </p>
        )}
        {!caps ? (
          <p>
            <Copy k="capsUnset" />
          </p>
        ) : (
          !linkRefused &&
          link !== 'done' && (
            <div className="app-stack app-stack--col">
              {stream ? (
                <>
                  <video className="lt-media" data-mirror ref={preview} autoPlay muted playsInline aria-label={t('cameraLabel')} />
                  <PFoot bare>
                    <Key variant="lime" type="button" disabled={disabled || busy} onPress={() => void take()}>
                      <Copy k={busy ? 'sending' : 'take'} />
                    </Key>
                    <Key variant="grey" type="button" disabled={busy} onPress={() => setStream(null)}>
                      <Copy k="stopCamera" />
                    </Key>
                  </PFoot>
                </>
              ) : (
                <Key
                  variant="lime"
                  type="button"
                  disabled={disabled || busy || (token !== null && link === null)}
                  onPress={() => void openCamera()}
                >
                  <Copy k="openCamera" />
                </Key>
              )}
            </div>
          )
        )}
        {sent && (
          <p role="status" data-testid="verification__selfie-sent" data-status={sent.status}>
            <Copy k="sent" />
          </p>
        )}
        {token === null && !opened.broken && (
          <div className="app-stack app-stack--col" data-testid="verification__selfie-phone">
            {!phoneLink || !handoff ? (
              <Key variant="grey" type="button" disabled={disabled || busy} onPress={() => void startHandoff()}>
                <Copy k="usePhone" />
              </Key>
            ) : (
              <>
                <h3 className="app-head">
                  <Copy k="phoneTitle" />
                </h3>
                <p>
                  <Copy k="phoneHelp" />
                </p>
                {linkExpired ? (
                  <p role="alert" data-testid="verification__selfie-link-expired">
                    <Copy k="phoneExpired" />
                  </p>
                ) : (
                  <>
                    <PhoneCode value={phoneLink} label={t('qrLabel')} failed={t('qrFailed')} />
                    <p className="app-break">
                      <a className="app-link" href={phoneLink} data-testid="verification__selfie-link">
                        {phoneLink}
                      </a>
                    </p>
                    <p className="app-label app-t2" data-testid="verification__selfie-link-until">
                      <Copy k="phoneUntil" params={{ time: dates.clock(handoff.until, timeZone) }} />
                    </p>
                  </>
                )}
                {handoffTtlSeconds && (
                  <p className="app-label app-t2">
                    <Copy k="phoneRule" params={{ minutes: String(Math.round(handoffTtlSeconds / 60)) }} />
                  </p>
                )}
                <Key variant="grey" type="button" disabled={disabled || busy} onPress={() => void startHandoff()}>
                  <Copy k="newLink" />
                </Key>
              </>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <section
      className="app-stack app-stack--col"
      aria-labelledby={inSheet ? undefined : 'verification-selfie-title'}
      aria-label={inSheet ? t('title') : undefined}
      data-testid="verification__selfie"
    >
      {!inSheet && (
        <h2 className="app-head" id="verification-selfie-title">
          <Copy k="title" />
        </h2>
      )}
      <p className="app-label app-t2">
        <Copy k="intro" />
      </p>
      {body()}
      {problem && (
        <div role="alert" data-testid="verification__selfie-problem">
          {problem.kind === 'copy' ? <p>{problem.text}</p> : <Failure result={problem.result} retry={problem.retry} />}
        </div>
      )}
    </section>
  );
}
