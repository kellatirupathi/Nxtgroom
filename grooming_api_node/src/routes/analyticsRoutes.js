import { Router } from "express";
import { boaCollegeOf, requirePage } from "../services/pageAccess.js";
import { AnalyticsQueryError, checkinAnalytics, formAnalytics } from "../services/analytics.js";
import { asyncRoute } from "../utils.js";

export const analyticsRouter = Router();

// A BOA given the Analytics page sees their own institute only.
for (const [path, load] of [["/checkins", checkinAnalytics], ["/forms", formAnalytics]]) {
  analyticsRouter.get(
    path,
    requirePage("analytics"),
    asyncRoute(async (req, res) => {
      try {
        return res.json(await load(req.app.locals.db, req.query, { collegeId: boaCollegeOf(req) }));
      } catch (error) {
        if (error instanceof AnalyticsQueryError) return res.status(422).json({ detail: error.message });
        throw error;
      }
    })
  );
}
