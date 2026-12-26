'use strict';
/*
 How many chats may go to the real AI (it costs the owner money). Kept apart from everything else, so it can be checked without any AI (site-test.js).
   all    chats of the show and the website together, until the host fills up again (R does not do that; F on the host screen does)
   site   the website's part of that, at most half, so the show always has its own
   each   chats of one website visitor
   day    all chats of one day. Filling up does not raise it. It is counted in memory: a restart of the program begins again
*/
module.exports = function makeBudget({ all, each, day, clock }) {
  const site = Math.floor(all / 2), today = () => new Date(clock ? clock() : Date.now()).toISOString().slice(0, 10);
  let used = 0, usedSite = 0, date = today(), usedDay = 0, people = new Map();
  const room = () => { if (date !== today()) { date = today(); usedDay = 0; } return Math.max(0, Math.min(all - used, day - usedDay)); };
  return {
    each, left: room,
    leftSite: () => Math.max(0, Math.min(site - usedSite, room())),
    mine: key => Math.max(0, each - (people.get(key) || 0)),
    take(key) { room(); used++; usedDay++; if (key) { usedSite++; people.set(key, (people.get(key) || 0) + 1); } },     // key: a website visitor; without one it is a phone in the show
    fill() { used = 0; usedSite = 0; people = new Map(); },
    view: () => ({ left: room(), of: all, today: usedDay, day }),
  };
};
