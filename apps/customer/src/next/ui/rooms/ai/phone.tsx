import { Pane } from '../../phone/pool.tsx';
import { AssistantRoom, type Props } from './room.tsx';

export function YourAI(props: Props) {
  return (
    <AssistantRoom
      {...props}
      phone={true}
      pane={(label, children) => (
        <Pane label={label} className="ai-pane">
          {children}
        </Pane>
      )}
    />
  );
}
