// volt-room: /predict/positions
import { RecordListTemplate } from '@intafaced/ui/lit/templates';
import { PredictMarkets } from '../predict-room/PredictRoom';
import { predictionCatalogueCopy } from '../prediction-catalogue-copy';
import { moreRoomRoutesCopy } from '../more-room-routes-copy';

export function PredictPositionsRoom() {
  const { t } = predictionCatalogueCopy.useCopy();
  const routes = moreRoomRoutesCopy.useCopy();
  return <RecordListTemplate title={routes.t('positions')} description={t('scope')} state={{ kind: 'ready' }} list={<PredictMarkets />} />;
}
