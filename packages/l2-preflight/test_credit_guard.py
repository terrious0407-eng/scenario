import unittest

from credit_guard import check_settings


class CreditGuardTests(unittest.TestCase):
    def test_explicitly_disabled(self):
        self.assertEqual(check_settings({"useG1Credits": False}), "local_explicit_off")

    def test_owner_attestation(self):
        for settings in ({}, {"useG1Credits": None}):
            with self.subTest(settings=settings):
                self.assertEqual(check_settings(settings), "owner_attested_off")

    def test_enabled_or_malformed_credit_setting(self):
        for value in (True, "false", 0, 1):
            with self.subTest(value=value), self.assertRaisesRegex(RuntimeError, "AGY_CREDITS_ON_OR_INVALID"):
                check_settings({"useG1Credits": value})

    def test_cloud_project(self):
        with self.assertRaisesRegex(RuntimeError, "AGY_GCP_PROJECT_FORBIDDEN"):
            check_settings({"useG1Credits": False, "gcp": {"project": "example"}})

    def test_invalid_settings_document(self):
        for value in (None, [], "false"):
            with self.subTest(value=value), self.assertRaisesRegex(RuntimeError, "AGY_SETTINGS_INVALID"):
                check_settings(value)
