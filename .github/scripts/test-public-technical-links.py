#!/usr/bin/env python3
"""Regression checks for the public technical reference gate."""
import ast
import gzip
import hashlib
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name("audit-public-technical-links.py")

class GateTests(unittest.TestCase):
    def run_gate(self, contents, *args):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for name, value in contents.items():
                target = root / name
                target.parent.mkdir(parents=True, exist_ok=True)
                if isinstance(value, bytes):
                    target.write_bytes(value)
                else:
                    target.write_text(value, encoding="utf-8")
            return subprocess.run([sys.executable, str(SCRIPT), tmp, *args],
                                  capture_output=True, text=True)

    def test_clean_and_review(self):
        result = self.run_gate({"index.html": "https://erwin.vwgroup-datahub.com/ https://static.nhtsa.gov/odi/tsbs/2023/MC-00000000-0001.pdf"}, "--enforce")
        self.assertEqual(result.returncode, 0)
        self.assertIn("review references: 1", result.stdout)

    def test_known_restricted_document(self):
        result = self.run_gate({"en/page.html": "https://static.nhtsa.gov/odi/tsbs/2019/MC-10158729-0001.pdf#page=6"}, "--enforce")
        self.assertEqual(result.returncode, 1)
        self.assertIn("Blocked references: 1", result.stdout)

    def test_audi_training_and_repair_documents(self):
        for doc in ("2024/MC-11009928-0001.pdf", "2021/MC-10194495-0001.pdf"):
            with self.subTest(doc=doc):
                result = self.run_gate({"de/page.html": "https://static.nhtsa.gov/odi/tsbs/" + doc + "#page=1"}, "--enforce")
                self.assertEqual(result.returncode, 1)
                self.assertIn("Blocked references: 1", result.stdout)

    def test_vw_service_procedures(self):
        for doc in ("2019/MC-10162897-0001.pdf", "2021/MC-10198575-0001.pdf", "2021/MC-10188560-0001.pdf"):
            with self.subTest(doc=doc):
                result = self.run_gate({"en/page.html": "https://static.nhtsa.gov/odi/tsbs/" + doc + "#page=2"}, "--enforce")
                self.assertEqual(result.returncode, 1)
                self.assertIn("Blocked references: 1", result.stdout)

    def test_heating_and_tdi_service_procedures(self):
        for doc in ("2023/MC-10230646-0001.pdf", "2015/MC-10119938-9999.pdf", "2022/MC-10208283-0001.pdf"):
            with self.subTest(doc=doc):
                result = self.run_gate({"de/page.html": "https://static.nhtsa.gov/odi/tsbs/" + doc + "#page=2"}, "--enforce")
                self.assertEqual(result.returncode, 1)
                self.assertIn("Blocked references: 1", result.stdout)

    def test_jerking_and_battery_workshop_documents(self):
        for doc in ("2013/MC-10157577-9999.pdf", "2021/MC-10198232-0001.pdf", "2021/MC-10204722-0001.pdf", "2023/MC-10236096-0001.pdf"):
            with self.subTest(doc=doc):
                result = self.run_gate({"de/page.html": "https://static.nhtsa.gov/odi/tsbs/" + doc + "#page=1"}, "--enforce")
                self.assertEqual(result.returncode, 1)
                self.assertIn("Blocked references: 1", result.stdout)

    def test_alignment_acc_and_power_loss_workshop_documents(self):
        for doc in ("2013/SB-10067198-5290.pdf", "2022/MC-10226547-0001.pdf", "2014/MC-10120206-9999.pdf", "2019/MC-10162821-0001.pdf", "2022/MC-10220338-0001.pdf"):
            with self.subTest(doc=doc):
                result = self.run_gate({"de/page.html": "https://static.nhtsa.gov/odi/tsbs/" + doc + "#page=1"}, "--enforce")
                self.assertEqual(result.returncode, 1)
                self.assertIn("Blocked references: 1", result.stdout)

    def test_dpf_and_door_workshop_documents(self):
        for doc in ("2015/MC-10123762-9999.pdf", "2022/MC-10208280-0001.pdf"):
            with self.subTest(doc=doc):
                result = self.run_gate({"de/page.html": "https://static.nhtsa.gov/odi/tsbs/" + doc + "#page=1"}, "--enforce")
                self.assertEqual(result.returncode, 1)
                self.assertIn("Blocked references: 1", result.stdout)

    def test_tailgate_misfire_and_timing_service_documents(self):
        for doc in ("2021/MC-10199782-0001.pdf", "2023/MC-10238297-0001.pdf", "2016/SB-10093541-0699.pdf"):
            with self.subTest(doc=doc):
                result = self.run_gate({"de/page.html": "https://static.nhtsa.gov/odi/tsbs/" + doc}, "--enforce")
                self.assertEqual(result.returncode, 1)
                self.assertIn("Blocked references: 1", result.stdout)

    def test_wheel_speed_workshop_documents(self):
        for doc in ("MC-10238619-9999.pdf", "MC-10238621-9999.pdf"):
            with self.subTest(doc=doc):
                result = self.run_gate({"de/page.html": "https://static.nhtsa.gov/odi/tsbs/2014/" + doc + "#page=1"}, "--enforce")
                self.assertEqual(result.returncode, 1)
                self.assertIn("Blocked references: 1", result.stdout)

    def test_hvac_and_crankcase_workshop_documents(self):
        for doc in ("2019/MC-10165516-0001.pdf", "2019/MC-10168364-0001.pdf", "2015/MC-10119856-9999.pdf", "2018/MC-10145089-9999.pdf"):
            with self.subTest(doc=doc):
                result = self.run_gate({"de/page.html": "https://static.nhtsa.gov/odi/tsbs/" + doc}, "--enforce")
                self.assertEqual(result.returncode, 1)
                self.assertIn("Blocked references: 1", result.stdout)

    def test_water_ingress_workshop_documents(self):
        for doc in ("MC-10122775-9999.pdf", "MC-10121363-9999.pdf", "MC-10158675-0001.pdf", "MC-10171973-0001.pdf", "MC-10212145-0001.pdf", "MC-10243973-0001.pdf", "MC-10171995-0001.pdf"):
            with self.subTest(doc=doc):
                result = self.run_gate({"de/page.html": "https://static.nhtsa.gov/odi/tsbs/2020/" + doc}, "--enforce")
                self.assertEqual(result.returncode, 1)
                self.assertIn("Blocked references: 1", result.stdout)

    def test_us_maintenance_schedule_remains_review_only(self):
        result = self.run_gate({"en/page.html": "https://static.nhtsa.gov/odi/tsbs/2021/MC-10190993-0001.pdf"}, "--enforce")
        self.assertEqual(result.returncode, 0)
        self.assertIn("review references: 1", result.stdout)

    def test_retained_informational_bulletins(self):
        for doc in ("2017/MC-10127752-9999.pdf", "2020/MC-10172604-0001.pdf", "2022/MC-10208466-0001.pdf"):
            with self.subTest(doc=doc):
                result = self.run_gate({"en/page.html": "https://static.nhtsa.gov/odi/tsbs/" + doc}, "--enforce")
                self.assertEqual(result.returncode, 0)
                self.assertIn("review references: 1", result.stdout)

    def test_private_link_redacted(self):
        marker = "synthetic-private-test-id"
        result = self.run_gate({"uk/data.json": r'https:\/\/drive.google.com\/file\/d\/' + marker}, "--enforce")
        self.assertEqual(result.returncode, 1)
        self.assertNotIn(marker, result.stdout + result.stderr)

    def test_scheme_relative_and_bare_links(self):
        for link in (
            "//drive.google.com/file/d/synthetic-private-test-id",
            "docs.google.com/document/d/synthetic-private-test-id",
            r"\/\/drive.google.com\/file\/d\/synthetic-private-test-id",
            "&#47;&#47;docs.google.com/document/d/synthetic-private-test-id",
            "//static.nhtsa.gov/odi/tsbs/2019/MC-10158729-0001.pdf",
            "static.nhtsa.gov/odi/tsbs/2019/MC-10158729-0001.pdf",
        ):
            with self.subTest(link=link):
                result = self.run_gate({"ua/data.json": link}, "--enforce")
                self.assertEqual(result.returncode, 1)
                self.assertIn("Blocked references: 1", result.stdout)
                self.assertNotIn("synthetic-private-test-id", result.stdout + result.stderr)

    def test_known_hosts_not_confused_with_lookalikes(self):
        result = self.run_gate({"vi/app.js": "https://drive.google.com.example.org/file/d/test https://example.org/docs.google.com/document/d/test"}, "--enforce")
        self.assertEqual(result.returncode, 0)
        self.assertIn("Blocked references: 0", result.stdout)

    def test_public_bulletin_review_still_nonblocking(self):
        result = self.run_gate({"en/page.html": "//static.nhtsa.gov/odi/tsbs/2023/MC-00000000-0001.pdf"}, "--enforce")
        self.assertEqual(result.returncode, 0)
        self.assertIn("review references: 1", result.stdout)

    def test_report_only(self):
        result = self.run_gate({"vi/app.js": "https://docs.google.com/document/d/synthetic-private-test-id"})
        self.assertEqual(result.returncode, 0)
        self.assertIn("Blocked references: 1", result.stdout)

    def test_oil_service_documents_and_information_only(self):
        for doc in ("2013/MC-10121325-9999.pdf", "2015/MC-10123603-9999.pdf", "2015/MC-10123719-9999.pdf"):
            with self.subTest(doc=doc):
                result = self.run_gate({"de/page.html": "https://static.nhtsa.gov/odi/tsbs/" + doc + "#page=1"}, "--enforce")
                self.assertEqual(result.returncode, 1)
                self.assertIn("Blocked references: 1", result.stdout)
        result = self.run_gate({"index.html": "https://static.nhtsa.gov/odi/tsbs/2020/MC-10171998-0001.pdf"}, "--enforce")
        self.assertEqual(result.returncode, 0)
        self.assertIn("review references: 1", result.stdout)

    def test_dsg_workshop_and_maintenance_references(self):
        for doc in ("2020/MC-10178438-0001.pdf", "2023/MC-10242931-0001.pdf"):
            with self.subTest(doc=doc):
                result = self.run_gate({"de/page.html": "https://static.nhtsa.gov/odi/tsbs/" + doc + "#page=1"}, "--enforce")
                self.assertEqual(result.returncode, 1)
                self.assertIn("Blocked references: 1", result.stdout)
        result = self.run_gate({"index.html": "https://static.nhtsa.gov/odi/tsbs/2019/MC-10168645-0001.pdf#page=2"}, "--enforce")
        self.assertEqual(result.returncode, 0)
        self.assertIn("review references: 1", result.stdout)

    def test_selector_and_oil_workshop_documents(self):
        for doc in ("2020/MC-10172599-0001.pdf", "2020/MC-10171808-0001.pdf", "2013/MC-10242669-9999.pdf", "2014/MC-10125536-9999.pdf"):
            with self.subTest(doc=doc):
                result = self.run_gate({"de/page.html": "https://static.nhtsa.gov/odi/tsbs/" + doc + "#page=2"}, "--enforce")
                self.assertEqual(result.returncode, 1)
                self.assertIn("Blocked references: 1", result.stdout)

    def test_timing_glow_plug_blower_and_alltrack_information(self):
        for doc in ("2017/MC-10118409-9999.pdf", "2014/MC-10120324-9999.pdf", "2016/MC-10126863-9999.pdf"):
            with self.subTest(doc=doc):
                result = self.run_gate({"de/page.html": "https://static.nhtsa.gov/odi/tsbs/" + doc + "#page=1"}, "--enforce")
                self.assertEqual(result.returncode, 1)
                self.assertIn("Blocked references: 1", result.stdout)
        result = self.run_gate({"index.html": "https://static.nhtsa.gov/odi/tsbs/2016/MC-10130166-9999.pdf#page=1"}, "--enforce")
        self.assertEqual(result.returncode, 0)
        self.assertIn("review references: 1", result.stdout)

    def test_confirmed_legacy_and_new_workshop_documents(self):
        for doc in ("2022/MC-10209422-0001.pdf", "2022/MC-10209418-0001.pdf",
                    "2016/MC-10118340-9999.pdf", "2019/MC-10166730-0001.pdf",
                    "2013/SB-10068131-6903.pdf", "2024/MC-10251623-0001.pdf"):
            with self.subTest(doc=doc):
                result = self.run_gate({"de/page.html": "https://static.nhtsa.gov/odi/tsbs/" + doc + "#page=1"}, "--enforce")
                self.assertEqual(result.returncode, 1)
                self.assertIn("Blocked references: 1", result.stdout)
        result = self.run_gate({"index.html": "https://static.nhtsa.gov/odi/tsbs/2012/SB-10063888-7690.pdf#page=1"}, "--enforce")
        self.assertEqual(result.returncode, 0)
        self.assertIn("review references: 1", result.stdout)

    def test_confirmed_legacy_evap_fuel_boost_intake_brake_documents(self):
        for doc in ("2013/SB-10067176-5290.pdf", "2015/MC-10123100-9999.pdf", "2015/MC-10122981-9999.pdf", "2015/MC-10123028-9999.pdf", "2022/MC-10217691-0001.pdf"):
            with self.subTest(doc=doc):
                result = self.run_gate({"de/page.html": "https://static.nhtsa.gov/odi/tsbs/" + doc}, "--enforce")
                self.assertEqual(result.returncode, 1)
                self.assertIn("Blocked references: 1", result.stdout)

    def test_additional_source_and_asset_extensions(self):
        for suffix in (".mjs", ".cjs", ".py", ".css", ".svg", ".yaml", ".yml", ".ts", ".tsx", ".jsx"):
            with self.subTest(suffix=suffix):
                result = self.run_gate({"ua/data" + suffix: "https://drive.google.com/file/d/synthetic-private-test-id"}, "--enforce")
                self.assertEqual(result.returncode, 1)
                self.assertIn("Blocked references: 1", result.stdout)
                self.assertNotIn("synthetic-private-test-id", result.stdout + result.stderr)
                result = self.run_gate({"vi/data" + suffix: "https://erwin.vwgroup-datahub.com/"}, "--enforce")
                self.assertEqual(result.returncode, 0)
                self.assertIn("Blocked references: 0", result.stdout)

    def test_confirmed_legacy_workshop_and_training_documents(self):
        for doc in (
            "2014/MC-10238023-9999.pdf",
            "2012/SB-10045560-1452.pdf",
            "2021/MC-10190516-0001.pdf",
            "2013/MC-10073838-2280.pdf",
            "2021/MC-10187508-0001.pdf",
            "2022/MC-10208920-0001.pdf",
            "2022/MC-10224370-0001.pdf",
            "2021/MC-10205518-0001.pdf",
            "2014/MC-10241738-9999.pdf",
            "2020/MC-10181436-0001.pdf",
            "2016/MC-10130027-9999.pdf",
            "2014/SB-10067763-2280.pdf",
            "2014/MC-10122336-9999.pdf",
            "2022/MC-10228180-0001.pdf",
        ):
            with self.subTest(doc=doc):
                result = self.run_gate({"de/page.html": "https://static.nhtsa.gov/odi/tsbs/" + doc + "#page=1"}, "--enforce")
                self.assertEqual(result.returncode, 1)
                self.assertIn("Blocked references: 1", result.stdout)
        # Public informational oil approval list, not a workshop procedure.
        result = self.run_gate({"index.html": "https://static.nhtsa.gov/odi/tsbs/2023/MC-10237427-0001.pdf"}, "--enforce")
        self.assertEqual(result.returncode, 0)
        self.assertIn("review references: 1", result.stdout)

    def test_confirmed_a3_training_pcv_and_diesel_workshop_documents(self):
        for doc in ("2013/MC-10242674-9999.pdf", "2022/MC-10209103-0002.pdf",
                    "2020/MC-10176955-0001.pdf"):
            with self.subTest(doc=doc):
                result = self.run_gate({"index.html": "https://static.nhtsa.gov/odi/tsbs/" + doc + "#page=2"}, "--enforce")
                self.assertEqual(result.returncode, 1)
                self.assertIn("Blocked references: 1", result.stdout)
        for doc in ("2020/MC-10172604-0001.pdf", "2022/MC-10208466-0001.pdf",
                    "2021/MC-10190993-0001.pdf", "2015/MC-10127716-9999.pdf"):
            with self.subTest(doc=doc):
                result = self.run_gate({"index.html": "https://static.nhtsa.gov/odi/tsbs/" + doc}, "--enforce")
                self.assertEqual(result.returncode, 0)
                self.assertIn("review references: 1", result.stdout)


    def test_drive_download_host_redacted(self):
        marker = "synthetic-private-download-test"
        for prefix in ("https://", "//", ""):
            with self.subTest(prefix=prefix):
                url = prefix + "drive.usercontent.google.com/download?id=" + marker
                result = self.run_gate({"index.html": url}, "--enforce")
                self.assertEqual(result.returncode, 1)
                self.assertIn("Blocked references: 1", result.stdout)
                self.assertNotIn(marker, result.stdout)
                self.assertNotIn(marker, result.stderr)
        result = self.run_gate({"index.html": "https://drive.usercontent.google.com.example.invalid/download?id=" + marker}, "--enforce")
        self.assertEqual(result.returncode, 0)
        self.assertIn("Blocked references: 0", result.stdout)

    def test_confirmed_scr_fuel_and_turbo_workshop_documents(self):
        for doc in ("2022/MC-10208298-0001.pdf", "2016/MC-10121170-9999.pdf", "2013/SB-10052519-6931.pdf"):
            with self.subTest(doc=doc):
                result = self.run_gate({"index.html": "https://static.nhtsa.gov/odi/tsbs/" + doc}, "--enforce")
                self.assertEqual(result.returncode, 1)
                self.assertIn("Blocked references: 1", result.stdout)
        # Driver-operable jacking mode information remains review-only.
        result = self.run_gate({"index.html": "https://static.nhtsa.gov/odi/tsbs/2019/MC-10165537-0001.pdf#page=4"}, "--enforce")
        self.assertEqual(result.returncode, 0)
        self.assertIn("review references: 1", result.stdout)

    def test_confirmed_fuel_intake_charge_air_and_svm_documents(self):
        for doc in ("2014/MC-10121291-9999.pdf", "2015/MC-10123051-9999.pdf",
                    "2021/MC-10201483-0001.pdf", "2024/MC-10251639-0001.pdf",
                    "2023/MC-10238301-0001.pdf"):
            with self.subTest(doc=doc):
                result = self.run_gate({"index.html": "https://static.nhtsa.gov/odi/tsbs/" + doc + "#page=1"}, "--enforce")
                self.assertEqual(result.returncode, 1)
                self.assertIn("Blocked references: 1", result.stdout)
        result = self.run_gate({"index.html": "https://static.nhtsa.gov/odi/tsbs/2019/MC-10168645-0001.pdf#page=2"}, "--enforce")
        self.assertEqual(result.returncode, 0)
        self.assertIn("review references: 1", result.stdout)

    def test_confirmed_ac_timing_training_fuel_and_cooling_documents(self):
        for doc in ("2014/SB-10070415-2280.pdf", "2020/MC-10175389-0001.pdf",
                    "2017/MC-10133347-9999.pdf", "2014/MC-10122449-9999.pdf",
                    "2020/MC-10174576-0001.pdf", "2023/MC-10248154-0001.pdf"):
            with self.subTest(doc=doc):
                result = self.run_gate({"index.html": "https://static.nhtsa.gov/odi/tsbs/" + doc + "#page=1"}, "--enforce")
                self.assertEqual(result.returncode, 1)
                self.assertIn("Blocked references: 1", result.stdout)
        for doc in ("2016/MC-10236438-9999.pdf", "2020/MC-10171998-0001.pdf",
                    "2019/MC-10168645-0001.pdf"):
            with self.subTest(doc=doc):
                result = self.run_gate({"index.html": "https://static.nhtsa.gov/odi/tsbs/" + doc}, "--enforce")
                self.assertEqual(result.returncode, 0)
                self.assertIn("review references: 1", result.stdout)



    def test_encoded_drive_links_and_alternate_download_host(self):
        marker = "synthetic-private-test-id"
        for link in (
            "https://drive.googleusercontent.com/download?id=" + marker,
            "drive.googleusercontent.com/download?id=" + marker,
            "https%3A%2F%2Fdrive%2Egoogle%2Ecom%2Ffile%2Fd%2F" + marker,
            "https%253A%252F%252Fdocs%252Egoogle%252Ecom%252Fdocument%252Fd%252F" + marker,
            r"https\u003a\u002f\u002fdrive\u002egoogle\u002ecom\u002ffile\u002fd\u002f" + marker,
            "drive.google.com./file/d/" + marker,
        ):
            with self.subTest(link=link):
                result = self.run_gate({"vi/app.json": link}, "--enforce")
                self.assertEqual(result.returncode, 1)
                self.assertIn("Blocked references: 1", result.stdout)
                self.assertNotIn(marker, result.stdout + result.stderr)

    def test_extensionless_host_configuration(self):
        for name in ("_redirects", "_headers"):
            with self.subTest(name=name):
                result = self.run_gate({name: "/sample https://drive.google.com/file/d/synthetic-private-test-id 302"}, "--enforce")
                self.assertEqual(result.returncode, 1)
                self.assertIn("Blocked references: 1", result.stdout)
                self.assertNotIn("synthetic-private-test-id", result.stdout + result.stderr)


    def test_removed_cooling_reference_provisional_hold(self):
        for prefix in ("", "en/", "de/"):
            with self.subTest(prefix=prefix):
                result = self.run_gate({
                    prefix + "page.html": "https://static.nhtsa.gov/odi/tsbs/2026/MC-11032141-0001.pdf#page=1"
                }, "--enforce")
                self.assertEqual(result.returncode, 1)
                self.assertIn("Blocked references: 1", result.stdout)
                self.assertNotIn("MC-11032141-0001", result.stdout + result.stderr)
        result = self.run_gate({"index.html": "https://erwin.vwgroup-datahub.com/"}, "--enforce")
        self.assertEqual(result.returncode, 0)
        self.assertIn("Blocked references: 0", result.stdout)


    def test_suspension_measurement_and_td1_diagnostic_documents(self):
        for doc in ("2022/MC-10216016-0001.pdf", "2023/MC-10244467-0001.pdf"):
            for prefix in ("", "en/", "de/", "uk/", "vi/"):
                with self.subTest(doc=doc, prefix=prefix):
                    result = self.run_gate({prefix + "page.html": "https://static.nhtsa.gov/odi/tsbs/" + doc + "#page=2"}, "--enforce")
                    self.assertEqual(result.returncode, 1)
                    self.assertIn("Blocked references: 1", result.stdout)
                    self.assertNotIn(doc, result.stdout)
        result = self.run_gate({"index.html": "https://erwin.vwgroup-datahub.com/"}, "--enforce")
        self.assertEqual(result.returncode, 0)
        self.assertIn("Blocked references: 0", result.stdout)


    def test_hv_measurement_provisional_hold(self):
        for prefix in ("", "en/", "de/", "uk/", "vi/"):
            with self.subTest(prefix=prefix):
                result = self.run_gate({prefix + "page.html": "https://static.nhtsa.gov/odi/tsbs/2024/MC-11001507-0001.pdf#page=6"}, "--enforce")
                self.assertEqual(result.returncode, 1)
                self.assertIn("Blocked references: 1", result.stdout)
                self.assertNotIn("MC-11001507-0001", result.stdout + result.stderr)
        result = self.run_gate({"index.html": "https://erwin.vwgroup-datahub.com/"}, "--enforce")
        self.assertEqual(result.returncode, 0)
        self.assertIn("Blocked references: 0", result.stdout)


    def test_38g3_workshop_document_and_public_owner_lookup(self):
        for prefix in ("", "en/", "de/", "uk/", "vi/"):
            with self.subTest(prefix=prefix):
                result = self.run_gate({prefix + "page.html": "https://static.nhtsa.gov/odi/tsbs/2025/MC-11016571-0001.pdf"}, "--enforce")
                self.assertEqual(result.returncode, 1)
                self.assertIn("Blocked references: 1", result.stdout)
                self.assertNotIn("MC-11016571-0001", result.stdout + result.stderr)
        result = self.run_gate({"index.html": "https://erwin.vwgroup-datahub.com/ https://www.vw.com/en/owners-and-services/about-my-vehicle/recalls.html"}, "--enforce")
        self.assertEqual(result.returncode, 0)
        self.assertIn("Blocked references: 0", result.stdout)


    def test_review_classification_is_separate_from_enforcement(self):
        info = "https://static.nhtsa.gov/odi/tsbs/2019/MC-10168645-0001.pdf"
        unknown = "https://static.nhtsa.gov/odi/tsbs/2025/MC-00000000-0001.pdf"
        result = self.run_gate({"index.html": info + "#page=2 " + info + "#page=2 " + unknown,
                                "en/index.html": info + "#page=1",
                                "de/index.html": unknown}, "--enforce")
        self.assertEqual(result.returncode, 0)
        self.assertIn("review references: 4", result.stdout)
        self.assertIn("retained-information=2; unclassified=2", result.stdout)
        self.assertIn("Review document paths: total=2; retained-information=1; unclassified=1", result.stdout)
        result = self.run_gate({"index.html": info + " https://drive.google.com/file/d/synthetic-private-test-id"}, "--enforce")
        self.assertEqual(result.returncode, 1)
        self.assertNotIn("synthetic-private-test-id", result.stdout + result.stderr)

    def test_retained_information_exact_document_path(self):
        result = self.run_gate({"index.html": "https://static.nhtsa.gov/odi/tsbs/2099/MC-10168645-0001.pdf"}, "--enforce")
        self.assertEqual(result.returncode, 0)
        self.assertIn("retained-information=0; unclassified=1", result.stdout)


    def test_scoped_kessy_retention_and_new_unclassified_pair_gate(self):
        old = "https://static.nhtsa.gov/odi/tsbs/2024/MC-11005904-0001.pdf#page=2"
        path = "rady-pro-ridice/keyless-nereaguje-na-kliku/index.html"
        flags = ("--enforce", "--enforce-new")
        result = self.run_gate({path: old}, *flags)
        self.assertEqual(result.returncode, 0)
        self.assertIn("New unclassified file-URL pairs: 0", result.stdout)
        self.assertIn("Extra occurrences of pending file-URL pairs: 0", result.stdout)
        self.assertIn("retained-information=1; unclassified=0", result.stdout)
        for prefix in ("en/", "de/"):
            result = self.run_gate({prefix + path: old}, *flags)
            self.assertEqual(result.returncode, 0)
            self.assertIn("retained-information=1; unclassified=0", result.stdout)
        for contents in ({"vi/new.json": old}, {"uk/new.json": old}, {path: old.replace("#page=2", "#page=1")},
                         {path: "https://static.nhtsa.gov/odi/tsbs/2025/MC-00000000-0001.pdf"}):
            with self.subTest(contents=contents):
                result = self.run_gate(contents, *flags)
                self.assertEqual(result.returncode, 1)
                self.assertIn("New unclassified file-URL pairs: 1", result.stdout)
        result = self.run_gate({"index.html": "https://static.nhtsa.gov/odi/tsbs/2019/MC-10168645-0001.pdf"}, *flags)
        self.assertEqual(result.returncode, 0)
        result = self.run_gate({"index.html": "https://erwin.vwgroup-datahub.com/ https://www.nhtsa.gov/recalls"}, *flags)
        self.assertEqual(result.returncode, 0)

    def test_legacy_kessy_scope(self):
        old = "https://static.nhtsa.gov/odi/tsbs/2024/MC-11005904-0001.pdf#page=2"
        path = "keyless-nereaguje-na-kliku/index.html"
        flags = ("--enforce", "--enforce-new")
        result = self.run_gate({path: old}, *flags)
        self.assertEqual(result.returncode, 1)
        result = self.run_gate({path: old}, *flags, "--legacy-articles")
        self.assertEqual(result.returncode, 0)
        self.assertIn("retained-information=1; unclassified=0", result.stdout)
        for contents in ({path: old + " " + old},
                         {path: old.replace("#page=2", "#page=1")},
                         {"other/index.html": old},
                         {"rady-pro-ridice/" + path: old}):
            with self.subTest(contents=contents):
                result = self.run_gate(contents, *flags, "--legacy-articles")
                self.assertEqual(result.returncode, 1)

    def test_extra_scoped_retained_occurrences_fail_closed(self):
        old = "https://static.nhtsa.gov/odi/tsbs/2024/MC-11005904-0001.pdf#page=2"
        path = "rady-pro-ridice/keyless-nereaguje-na-kliku/index.html"
        content = f'<a href="{old}">one</a><a href="{old}">two</a>'
        for flags, expected in ((("--enforce",), 0), (("--enforce", "--enforce-new"), 1)):
            with self.subTest(flags=flags):
                result = self.run_gate({path: content}, *flags)
                self.assertEqual(result.returncode, expected)
                self.assertIn("review references: 1", result.stdout)
                self.assertIn("New unclassified file-URL pairs: 0", result.stdout)
                self.assertIn("retained-information=1; unclassified=0", result.stdout)
            self.assertIn("Extra occurrences of pending file-URL pairs: 0", result.stdout)
            self.assertIn("Extra occurrences of scoped retained file-URL pairs: 1", result.stdout)
        # Both former CZ infotainment URL variants are now blocked.
        base = "https://static.nhtsa.gov/odi/tsbs/2024/MC-11008866-0001.pdf"
        for prefix in ("", "en/", "de/", "uk/", "vi/"):
            with self.subTest(prefix=prefix):
                path = prefix + "rady-pro-ridice/infotainment-nefunguje-spravne/index.html"
                result = self.run_gate({path: base + " " + base + "#page=2"},
                                       "--enforce", "--enforce-new")
                self.assertEqual(result.returncode, 1)
                self.assertIn("Blocked references: 2", result.stdout)
                self.assertNotIn("MC-11008866-0001", result.stdout + result.stderr)

    def test_four_workshop_copies_provisional_hold(self):
        documents = (
            ("2024", "MC-11008853-0001"),
            ("2025", "MC-11025439-0001"),
            ("2024", "MC-11008857-0001"),
            ("2024", "MC-11007224-0001"),
        )
        for prefix in ("", "en/", "de/", "uk/", "vi/"):
            for year, document in documents:
                with self.subTest(prefix=prefix, document=document):
                    url = f"https://static.nhtsa.gov/odi/tsbs/{year}/{document}.pdf"
                    result = self.run_gate({prefix + "page.html": url + " " + url + "#page=2"},
                                           "--enforce", "--enforce-new")
                    self.assertEqual(result.returncode, 1)
                    self.assertIn("Blocked references: 2", result.stdout)
                    self.assertNotIn(document, result.stdout + result.stderr)
        result = self.run_gate({"index.html": "https://erwin.vwgroup-datahub.com/ https://www.nhtsa.gov/recalls"},
                               "--enforce", "--enforce-new")
        self.assertEqual(result.returncode, 0)
        self.assertIn("Blocked references: 0", result.stdout)

    def test_travel_assist_and_quattro_workshop_copies_provisional_hold(self):
        for prefix in ("", "en/", "de/", "uk/", "vi/"):
            for year, document in (("2024", "MC-11007395-0001"), ("2026", "MC-11036901-0001")):
                with self.subTest(prefix=prefix, document=document):
                    url = f"https://static.nhtsa.gov/odi/tsbs/{year}/{document}.pdf"
                    mirror = f"https://static.oemdtc.com/NHTSA-PDFs/{document}.pdf"
                    result = self.run_gate({prefix + "page.html": url + " " + mirror},
                                           "--enforce", "--enforce-new")
                    self.assertEqual(result.returncode, 1)
                    self.assertIn("Blocked references: 2", result.stdout)
                    self.assertNotIn(document, result.stdout + result.stderr)

    def test_a3_cockpit_software_update_workshop_source(self):
        for prefix in ("", "en/", "de/", "uk/", "vi/"):
            with self.subTest(prefix=prefix):
                result = self.run_gate({prefix + "page.html":
                    "https://static.nhtsa.gov/odi/tsbs/2025/MC-11012508-0001.pdf#page=2"}, "--enforce", "--enforce-new")
                self.assertEqual(result.returncode, 1)
                self.assertIn("Blocked references: 1", result.stdout)
                self.assertNotIn("MC-11012508-0001", result.stdout + result.stderr)
        result = self.run_gate({"index.html": "https://erwin.vwgroup-datahub.com/"}, "--enforce", "--enforce-new")
        self.assertEqual(result.returncode, 0)
        self.assertIn("Blocked references: 0", result.stdout)


    def test_backup_archive_filenames_fail_closed(self):
        for name in ("page.HTML.BAK", "data.json.old", "private~",
                     "copy.zip", "copy.7z", "copy.tar.gz", "copy.rar", "copy.bz2", "copy.xz"):
            with self.subTest(name=name):
                result = self.run_gate({"vi/" + name: "synthetic-only"}, "--enforce")
                self.assertEqual(result.returncode, 1)
                self.assertIn("Artifact holds: 1", result.stdout)
                self.assertNotIn(name, result.stdout + result.stderr)

    def test_renamed_archive_signatures_fail_closed(self):
        for signature in (b"PK\x03\x04", b"PK\x05\x06", b"7z\xbc\xaf\x27\x1c",
                          b"Rar!\x1a\x07", b"\x1f\x8b", b"\x00" * 257 + b"ustar",
                          b"\xfd7zXZ\x00", b"BZh1", b"BZh9"):
            with self.subTest(signature=signature):
                result = self.run_gate({"asset.bin": signature + b"synthetic-only"}, "--enforce")
                self.assertEqual(result.returncode, 1)
                self.assertIn("Artifact holds: 1", result.stdout)
                self.assertNotIn("asset.bin", result.stdout + result.stderr)

    def test_reviewed_catalogues_only_at_exact_paths(self):
        site = Path(__file__).resolve().parents[2] / "jasservis.cz"
        for lang in ("", "en/", "de/"):
            path = lang + "kontrolky-a-vystrazna-hlaseni/tema-v1.bin"
            data = (site / path).read_bytes()
            with self.subTest(path=path):
                result = self.run_gate({path: data}, "--enforce", "--enforce-new")
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                self.assertIn("Artifact holds: 0", result.stdout)
                result = self.run_gate({"vi/" + path: data}, "--enforce")
                self.assertEqual(result.returncode, 1)
                self.assertIn("Artifact holds: 1", result.stdout)

    def test_invalid_catalogue_still_blocks(self):
        site = Path(__file__).resolve().parents[2] / "jasservis.cz"
        path = "kontrolky-a-vystrazna-hlaseni/tema-v1.bin"
        data = (site / path).read_bytes()
        for bad in (data + b"\x00", b"not-gzip", b"\x1f\x8bsynthetic-only",
                    gzip.compress(b"not JSON"), gzip.compress(b"[]"), gzip.compress(b"\xff")):
            with self.subTest(kind=bad[:8]):
                result = self.run_gate({path: bad}, "--enforce")
                self.assertEqual(result.returncode, 1)
                self.assertIn("Artifact holds: 1", result.stdout)
                self.assertNotIn(path, result.stdout + result.stderr)
    def test_changed_catalogue_bytes_warn_but_do_not_block(self):
        site = Path(__file__).resolve().parents[2] / "jasservis.cz"
        for lang in ("", "en/", "de/"):
            path = lang + "kontrolky-a-vystrazna-hlaseni/tema-v1.bin"
            data = (site / path).read_bytes()
            # Change only the gzip timestamp, leaving the generated content intact.
            changed = data[:4] + bytes([data[4] ^ 1]) + data[5:]
            self.assertEqual(gzip.decompress(data), gzip.decompress(changed))
            result = self.run_gate({path: changed}, "--enforce", "--enforce-new")
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            self.assertIn("::warning::Catalogue SHA-256", result.stdout)
            self.assertIn("Artifact holds: 0", result.stdout)

    def test_hash_warnings_do_not_suppress_reference_failures(self):
        for doc, reason in (("MC-10158729-0001", "Blocked references: 1"),
                            ("MC-00000000-0001", "New unclassified file-URL pairs: 1")):
            url = f"https://static.nhtsa.gov/odi/tsbs/2019/{doc}.pdf"
            for path, data in (
                ("kontrolky-a-vystrazna-hlaseni/tema-v1.bin", gzip.compress(json.dumps({"link": url}).encode())),
                ("wp-content/uploads/jasservis-2026/karticka-rychle-pomoci-skladaci-a4.pdf",
                 b"%PDF-1.7\n" + url.encode() + b"\n%%EOF"),
            ):
                with self.subTest(path=path, doc=doc):
                    result = self.run_gate({path: data}, "--enforce", "--enforce-new")
                    self.assertIn("::warning::", result.stdout)
                    self.assertEqual(result.returncode, 1)
                    self.assertIn(reason, result.stdout)

    def test_source_maps_scanned_for_private_links(self):
        marker = "synthetic-private-test-id"
        result = self.run_gate({"app.js.map": '{"sourcesContent":["https://drive.google.com/file/d/' + marker + '"]}'}, "--enforce")
        self.assertEqual(result.returncode, 1)
        self.assertIn("Blocked references: 1", result.stdout)
        self.assertNotIn(marker, result.stdout + result.stderr)
        result = self.run_gate({"app.js.map": '{"sourcesContent":["ordinary code"]}'}, "--enforce")
        self.assertEqual(result.returncode, 0)
        self.assertIn("Artifact holds: 0", result.stdout)

    def test_symlink_not_followed(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "public"
            root.mkdir()
            outside = Path(tmp) / "outside.txt"
            outside.write_text("synthetic-only", encoding="utf-8")
            (root / "link.txt").symlink_to(outside)
            (root / "missing").symlink_to(Path(tmp) / "absent")
            result = subprocess.run([sys.executable, str(SCRIPT), str(root), "--enforce"],
                                    capture_output=True, text=True)
            self.assertEqual(result.returncode, 1)
            self.assertIn("Artifact holds: 2", result.stdout)
            self.assertNotIn("link.txt", result.stdout + result.stderr)
            self.assertNotIn("outside.txt", result.stdout + result.stderr)

    def test_audi_roof_and_gearbox_workshop_documents(self):
        for doc in ("2025/MC-11012496-0001.pdf", "2024/MC-11005872-0001.pdf"):
            for prefix in ("", "en/", "de/", "uk/", "vi/"):
                with self.subTest(doc=doc, prefix=prefix):
                    result = self.run_gate({prefix + "page.html": "https://static.nhtsa.gov/odi/tsbs/" + doc + "#page=1"}, "--enforce", "--enforce-new")
                    self.assertEqual(result.returncode, 1)
                    self.assertIn("Blocked references: 1", result.stdout)
                    self.assertNotIn(doc, result.stdout)
        result = self.run_gate({"index.html": "https://erwin.vwgroup-datahub.com/"}, "--enforce", "--enforce-new")
        self.assertEqual(result.returncode, 0)
        self.assertIn("Blocked references: 0", result.stdout)

    def test_new_and_disguised_pdf_held(self):
        for name, data in (
            ("new.PDF", b"synthetic-only"),
            ("asset.bin", b"%PDF-1.7\nsynthetic-only"),
            ("asset.png", b"preamble\n%PDF-1.4\nsynthetic-only"),
        ):
            with self.subTest(name=name):
                result = self.run_gate({name: data}, "--enforce", "--enforce-new")
                self.assertEqual(result.returncode, 1)
                self.assertIn("Artifact holds: 1", result.stdout)
                self.assertNotIn(name, result.stdout + result.stderr)

    def test_pdf_baseline_exact_bytes_and_review_status(self):
        site = Path(__file__).resolve().parents[2] / "jasservis.cz"
        # Classify the checkout independently. A real update must not turn
        # this regression test into another fixed-hash deployment gate.
        baseline = next(ast.literal_eval(stmt.value) for stmt in ast.parse(SCRIPT.read_text()).body
                        if isinstance(stmt, ast.Assign) and isinstance(stmt.targets[0], ast.Name)
                        and stmt.targets[0].id == "reviewed_pdf_baseline")
        self.assertTrue(baseline)
        for path, expected in baseline.items():
            data = (site / path).read_bytes()
            with self.subTest(path=path):
                exact = (len(data), hashlib.sha256(data).hexdigest()) == expected
                result = self.run_gate({path: data}, "--enforce", "--enforce-new")
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                self.assertEqual("::warning::PDF" in result.stdout, not exact)
                self.assertIn("Existing PDFs pending content review: 0", result.stdout)
                self.assertIn(f"Content-reviewed PDFs with exact verified bytes: {int(exact)}", result.stdout)
                provenance = exact and path.endswith("JASSERVIS_cenik_sluzeb_od_2026-11-01.pdf")
                self.assertIn(f"Content-reviewed PDFs with provenance signature not validated: {int(provenance)}", result.stdout)
                for altered in (data + b"x", data[:-1] + bytes([data[-1] ^ 1])):
                    result = self.run_gate({path: altered}, "--enforce", "--enforce-new")
                    self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                    self.assertIn("::warning::PDF", result.stdout)
                    self.assertIn("Content-reviewed PDFs with exact verified bytes: 0", result.stdout)
                    self.assertIn("Artifact holds: 0", result.stdout)
                    self.assertNotIn(path, result.stdout + result.stderr)
                for name, altered in (("vi/" + path, data), (path, b"not a PDF"),
                                      (path, b"PK\x03\x04%PDF-1.7")):
                    result = self.run_gate({name: altered}, "--enforce", "--enforce-new")
                    self.assertEqual(result.returncode, 1)
                    self.assertIn("Artifact holds: 1", result.stdout)
                    self.assertNotIn(name, result.stdout + result.stderr)

    def test_unknown_suffixes_and_mislabeled_media_fail_closed(self):
        marker = "synthetic-private-test-id"
        content = "https://drive.google.com/file/d/" + marker
        for path in ("vi/private.log", "uk/export", "asset.dat", "photo.png",
                     "asset.woff", "asset.avif", "asset.mp4", "asset.eot@"):
            with self.subTest(path=path):
                result = self.run_gate({path: content}, "--enforce", "--enforce-new")
                self.assertEqual(result.returncode, 1)
                self.assertIn("Artifact holds: 1", result.stdout)
                self.assertNotIn(marker, result.stdout + result.stderr)

    def test_additional_text_and_domain_configuration_scanned(self):
        marker = "synthetic-private-test-id"
        content = "https://drive.google.com/file/d/" + marker
        for path in ("uk/data.tsv", "vi/generator.sh", "CNAME"):
            with self.subTest(path=path):
                result = self.run_gate({path: content}, "--enforce", "--enforce-new")
                self.assertEqual(result.returncode, 1)
                self.assertIn("Blocked references: 1", result.stdout)
                self.assertNotIn(marker, result.stdout + result.stderr)
        result = self.run_gate({"CNAME": "jasservis.cz\n", "_redirects": "/old /new 301\n"},
                               "--enforce", "--enforce-new")
        self.assertEqual(result.returncode, 0)
        self.assertIn("Artifact holds: 0", result.stdout)

    def test_existing_media_headers_and_legacy_font_alias(self):
        site = Path(__file__).resolve().parents[2] / "jasservis.cz"
        samples = (
            "wp-content/plugins/cherry-plugin/lib/js/FlexSlider/fonts/flexslider-icon.eot",
            "wp-content/plugins/cherry-plugin/lib/js/FlexSlider/fonts/flexslider-icon.eot@",
            "wp-content/plugins/cherry-plugin/lib/js/FlexSlider/fonts/flexslider-icon.ttf",
            "wp-content/plugins/cherry-plugin/lib/js/FlexSlider/fonts/flexslider-icon.woff",
            "wp-content/themes/theme53985/fonts/home/ubuntu-300.woff2",
            "wp-content/plugins/cherry-plugin/lib/js/owl-carousel/grabbing.png",
            "wp-content/uploads/2015/04/pravidelny-servis-banner-100x50.jpg",
            "wp-content/uploads/jasservis-2026/karticka-rychle-pomoci-rub.webp",
            "wp-content/plugins/motopress-content-editor-lite/images/ce/loading2.gif",
            "wp-content/uploads/2015/04/pravidelny-servis-banner-640.avif",
            "wp-content/uploads/2026/11/oil-flow-d.mp4",
            "wp-content/uploads/2026/11/oil-flow-d.webm",
        )
        result = self.run_gate({path: (site / path).read_bytes() for path in samples},
                               "--enforce", "--enforce-new")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("Artifact holds: 0", result.stdout)
        alias = samples[1]
        result = self.run_gate({"other.eot@": (site / alias).read_bytes()}, "--enforce")
        self.assertEqual(result.returncode, 1)
        self.assertIn("Artifact holds: 1", result.stdout)

    def test_unicode_bom_text_scanned(self):
        marker = "synthetic-private-test-id"
        restricted = "https://drive.google.com/file/d/" + marker
        clean = "https://erwin.vwgroup-datahub.com/"
        for encoding in ("utf-8-sig", "utf-16", "utf-32"):
            for name in ("uk/data.json", "vi/app.js", "de/page.html"):
                with self.subTest(encoding=encoding, name=name):
                    result = self.run_gate({name: restricted.encode(encoding)}, "--enforce", "--enforce-new")
                    self.assertEqual(result.returncode, 1)
                    self.assertIn("Blocked references: 1", result.stdout)
                    self.assertNotIn(marker, result.stdout + result.stderr)
                    result = self.run_gate({name: clean.encode(encoding)}, "--enforce", "--enforce-new")
                    self.assertEqual(result.returncode, 0)
                    self.assertIn("Artifact holds: 0", result.stdout)

    def test_ambiguous_or_malformed_text_held(self):
        for data in ("synthetic-only".encode("utf-16-le"),
                     b"\xff\xfe\x00", b"\xffbad", b"test\x00"):
            with self.subTest(data=data):
                result = self.run_gate({"vi/data.json": data}, "--enforce", "--enforce-new")
                self.assertEqual(result.returncode, 1)
                self.assertIn("Artifact holds: 1", result.stdout)
                self.assertNotIn("vi/data.json", result.stdout + result.stderr)

if __name__ == "__main__":
    unittest.main()
