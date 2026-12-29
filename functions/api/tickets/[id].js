import { getTicket } from '../../_lib/tickets.js';

export const onRequestGet = ({ request, env, params }) => getTicket(request, env, params.id);
