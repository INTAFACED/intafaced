import { Pane } from '../../glass/pool.tsx';
import { AssistantRoom, type Props } from './room.tsx';

export function YourAI(props: Props) {
  return (
    <AssistantRoom
      {...props}
      phone={false}
      pane={(label, children) => (
        <Pane label={label} className="ai-pane">
          {children}
        </Pane>
      )}
    />
  );
}
