import { removeModerator } from '../../_lib/tickets.js';

export const onRequestDelete = ({ request, env, params }) => removeModerator(request, env, params.player);
