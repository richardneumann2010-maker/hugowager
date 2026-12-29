import { sendTicketMessage } from '../../../_lib/tickets.js';

export const onRequestPost = ({ request, env, params }) => sendTicketMessage(request, env, params.id);
