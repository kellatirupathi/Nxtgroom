import { useCallback, useEffect, useState } from 'react';
import { LOCATION_CHANGE_EVENT } from '../../routes';
import { ticketRouteFromPath, type TicketRoute } from '../../lib/supportTickets';

// Which Help Desk / Support view the address bar points at, kept in step with navigation.
export function useTicketRoute(base: '/help-desk' | '/support'): TicketRoute {
  const read = useCallback(() => ticketRouteFromPath(window.location.pathname, base), [base]);
  const [route, setRoute] = useState<TicketRoute>(read);
  useEffect(() => {
    const update = () => setRoute(read());
    window.addEventListener('popstate', update);
    window.addEventListener(LOCATION_CHANGE_EVENT, update);
    return () => {
      window.removeEventListener('popstate', update);
      window.removeEventListener(LOCATION_CHANGE_EVENT, update);
    };
  }, [read]);
  return route;
}
