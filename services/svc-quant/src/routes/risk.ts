import { checkAgentPermission, checkCaps, checkTradingOn, riskScreenOf } from '../risk/rules.js';
import { router } from '@intafaced/contracts/trpc';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { QUANT_RISK_GET, QUANT_RISK_SET, QUANT_RISK_TRADING } from '@intafaced/contracts/quant-strategy-settings-procedures';
import { quantRefusal, toTrpc, type QuantCore } from './core.js';
import { forwardedOfContext } from '../risk/agent-permission.js';

/**
 * `quant.risk.*`, mounted from its records (`@intafaced/contracts/quant-strategy-settings-procedures`). Every answer
 * carries the platform's live switch, so the screen says in words when live is off (J-algo-dev-06 #5).
 */
export function riskRoutes(core: QuantCore) {
  const { risk, agentPermissions, liveStrategy, newestVersion, accountOf, liveSwitchOn } = core;
  return router({
    get: mountRecord(
      QUANT_RISK_GET,
      async ({ input, ctx }) => {
        try {
          const accountId = accountOf(ctx, input.accountId);
          const found = await liveStrategy(accountId, input.strategyId);
          return riskScreenOf({
            strategyId: found.id,
            latestVersion: newestVersion(found),
            stored: await risk.get({ accountId, strategyId: found.id }),
            liveEnabled: await liveSwitchOn(),
          });
        } catch (err) {
          toTrpc(err);
        }
      },
      quantRefusal,
    ),
    set: mountRecord(
      QUANT_RISK_SET,
      async ({ input, ctx }) => {
        try {
          const accountId = accountOf(ctx, input.accountId);
          const found = await liveStrategy(accountId, input.strategyId);
          const { caps, floorPolicy } = checkCaps(input.caps, input.floorPolicy);
          const saved = await risk.saveCaps({ accountId, strategyId: found.id, caps, floorPolicy });
          // A cap cleared while trading is on turns the switch off: it never stays on with a blank cap.
          const latest = newestVersion(found);
          if (saved.tradingVersion !== null && Object.values(caps).some((value) => value === null)) {
            return riskScreenOf({
              strategyId: found.id,
              latestVersion: latest,
              stored: await risk.setTrading({ accountId, strategyId: found.id, version: null }),
              liveEnabled: await liveSwitchOn(),
            });
          }
          return riskScreenOf({ strategyId: found.id, latestVersion: latest, stored: saved, liveEnabled: await liveSwitchOn() });
        } catch (err) {
          toTrpc(err);
        }
      },
      quantRefusal,
    ),
    trading: mountRecord(
      QUANT_RISK_TRADING,
      async ({ input, ctx }) => {
        try {
          const accountId = accountOf(ctx, input.accountId);
          const found = await liveStrategy(accountId, input.strategyId);
          const latest = newestVersion(found);
          const liveEnabled = await liveSwitchOn();
          if (input.on) {
            checkTradingOn(await risk.get({ accountId, strategyId: found.id }));
            // With live on, the switch also needs the wallet's signed agent permission for this version on its
            // sub-account, read from svc-trade as the person; one that can't be read is never read as signed. With live
            // off nothing is placed live, and the screen says so.
            if (liveEnabled) checkAgentPermission(await agentPermissions.activeFor(forwardedOfContext(ctx), found.id, latest), latest);
          }
          const saved = await risk.setTrading({ accountId, strategyId: found.id, version: input.on ? latest : null });
          return riskScreenOf({ strategyId: found.id, latestVersion: latest, stored: saved, liveEnabled });
        } catch (err) {
          toTrpc(err);
        }
      },
      quantRefusal,
    ),
  });
}
