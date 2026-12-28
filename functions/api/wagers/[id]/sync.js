import { syncWager } from '../../../_lib/wagers.js';

export const onRequestPost = ({ request, env, params }) => syncWager(request, env, params.id);
