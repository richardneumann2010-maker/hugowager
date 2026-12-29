import { createTicket, listTickets } from '../_lib/tickets.js';

export const onRequestGet = ({ request, env }) => listTickets(request, env);
export const onRequestPost = ({ request, env }) => createTicket(request, env);
