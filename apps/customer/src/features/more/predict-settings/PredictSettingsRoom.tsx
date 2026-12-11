// volt-room: /predict/settings
import { SettingsTemplate } from '@intafaced/ui/lit/templates';
import { PredictMarkets } from '../predict-room/PredictRoom';
import { predictionCatalogueCopy } from '../prediction-catalogue-copy';
import { moreRoomRoutesCopy } from '../more-room-routes-copy';

export function PredictSettingsRoom() {
  const { t } = predictionCatalogueCopy.useCopy();
  const routes = moreRoomRoutesCopy.useCopy();
  return (
    <SettingsTemplate
      title={routes.t('predictSettings')}
      description={t('scope')}
      state={{ kind: 'ready' }}
      sections={<PredictMarkets />}
    />
  );
}
