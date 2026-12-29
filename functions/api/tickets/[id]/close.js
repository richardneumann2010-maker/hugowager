import { closeTicket } from '../../../_lib/tickets.js';

export const onRequestPost = ({ request, env, params }) => closeTicket(request, env, params.id);
