// One bounded registry for chatbot Geo and the narrowly granted Config views.
import pg from "pg";
import {createDatabaseRegistry} from "../../server/db/registry.mjs";
export const chatbotDatabaseRegistry=createDatabaseRegistry({Pool:pg.Pool,roles:["geo","config"]});
