import unittest
from unittest.mock import patch

from backend import app as backend


class ApiTests(unittest.TestCase):
    def setUp(self):
        application = backend.create_app()
        application.config.update(TESTING=True)
        self.client = application.test_client()

    def test_unknown_endpoint_returns_json_404(self):
        response = self.client.get("/api/non-existent-endpoint")
        self.assertEqual(response.status_code, 404)
        self.assertTrue(response.is_json)
        self.assertFalse(response.json["success"])
        self.assertEqual(response.json["error"]["code"], "NOT_FOUND")

    def test_malformed_json_returns_json_400(self):
        response = self.client.post(
            "/api/auth/login",
            data="{bad-json",
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 400)
        self.assertTrue(response.is_json)
        self.assertEqual(response.json["error"]["code"], "INVALID_JSON")

    def test_health_reports_degraded_when_database_is_unavailable(self):
        def unavailable(*_args, **_kwargs):
            raise RuntimeError("missing test database")

        with patch.object(backend.db, "query", unavailable):
            response = self.client.get("/api/health")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["data"], {"status": "degraded", "database": "unavailable"})

    def test_authentication_protects_profile_without_database_access(self):
        response = self.client.get("/api/profile")
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.json["error"]["code"], "UNAUTHENTICATED")

    def test_career_scoring_preserves_weighted_recommendation_behavior(self):
        career = {
            "id": "1",
            "title": "Frontend Developer",
            "skills": [{"name": "JavaScript", "weight": 1}, {"name": "React", "weight": 1}],
            "interests": ["Building products", "Design"],
            "experience": ["Entry", "Mid"],
        }
        result = backend.score_career(career, {
            "skills": ["JavaScript"],
            "interests": ["Building products"],
            "experience": "Entry",
        })
        self.assertEqual(result["score"], 58)
        self.assertEqual(result["matchedSkills"], ["JavaScript"])
        self.assertEqual(result["missingSkills"], ["React"])


if __name__ == "__main__":
    unittest.main()

