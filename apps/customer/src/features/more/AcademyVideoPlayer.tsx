import { useCallback, useRef } from 'react';
import {
  academyItemVideoSchema,
  academyVideoPlaybackSchema,
  academyVideoPlayerSchema,
  academyVideoPositionSavedSchema,
  academyVideoPositionSchema,
} from '@intafaced/contracts/academy-catalogue';
import { useResource } from '../../shared/resource';
import { useApi, useSession } from '../session';
import { callAs } from '../../shared/api';
import { ACADEMY_VIDEO_PLAYER } from '@intafaced/contracts/academy-video-player-procedures';
import { ACADEMY_VIDEO_PLAYBACK } from '@intafaced/contracts/academy-video-playback-procedures';
import { ACADEMY_VIDEO_PROGRESS_GET, ACADEMY_VIDEO_PROGRESS_SET } from '@intafaced/contracts/academy-video-progress-procedures';
import { ACADEMY_ITEM_VIDEO } from '@intafaced/contracts/academy-item-video-procedures';

export function useVideoReads(videoSlug: string) {
  const api = useApi(),
    { userId } = useSession();
  const player = useResource(
    (signal) =>
      callAs(
        api,
        ACADEMY_VIDEO_PLAYER,
        { slug: videoSlug },
        academyVideoPlayerSchema.refine((p) => p.slug === videoSlug),
        { signal },
      ),
    `video-player:${userId}:${videoSlug}`,
  );
  const playback = useResource(
    (signal) =>
      callAs(
        api,
        ACADEMY_VIDEO_PLAYBACK,
        { slug: videoSlug },
        academyVideoPlaybackSchema.refine((p) => p.slug === videoSlug),
        { signal },
      ),
    `video-playback:${userId}:${videoSlug}`,
  );
  const position = useResource(
    (signal) =>
      callAs(
        api,
        ACADEMY_VIDEO_PROGRESS_GET,
        { videoSlug },
        academyVideoPositionSchema.refine((p) => p.videoSlug === videoSlug),
        { signal },
      ),
    `video-position:${userId}:${videoSlug}`,
  );
  const opened = useRef(Date.now());
  const count = useRef(0);
  const save = useCallback(
    async (positionSeconds: number) => {
      const key = `video:${videoSlug}:${opened.current}:${++count.current}`;
      const send = () =>
        callAs(
          api,
          ACADEMY_VIDEO_PROGRESS_SET,
          { videoSlug, positionSeconds, clientRequestId: key },
          academyVideoPositionSavedSchema.refine((p) => p.videoSlug === videoSlug),
        );
      const first = await send();
      const result = !first.ok && first.reason === 'uncertain' ? await send() : first;
      if (!result.ok) return result;
      return {
        ok: true as const,
        data: { positionSeconds: result.data.positionSeconds ?? positionSeconds, completedItems: result.data.completedItems },
      };
    },
    [api, videoSlug],
  );

  return { player, playback, position, save };
}

export function useItemVideo(itemSlug: string) {
  const api = useApi(),
    { userId } = useSession();
  const attached = useResource(
    (signal) =>
      callAs(
        api,
        ACADEMY_ITEM_VIDEO,
        { itemSlug },
        academyItemVideoSchema.refine((v) => v.itemSlug === itemSlug),
        { signal },
      ),
    `item-video:${userId}:${itemSlug}`,
  );
  return attached;
}
