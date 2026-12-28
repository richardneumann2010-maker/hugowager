import { withdrawWager } from '../../../_lib/wagers.js';

export const onRequestPost = ({ request, env, params }) => withdrawWager(request, env, params.id);
