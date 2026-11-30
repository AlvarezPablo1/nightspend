"""
Arma el atajo del iPhone que manda comprobantes a Nightspend (public/atajo-nightspend.shortcut).

    python3 scripts/atajo-iphone.py /tmp/atajo.shortcut
    shortcuts sign --mode anyone --input /tmp/atajo.shortcut --output public/atajo-nightspend.shortcut

La firma se hace en una Mac (comando `shortcuts`). Al instalarlo, Atajos pregunta la
dirección personal del usuario, que se genera en Ajustes.
"""
import plistlib, uuid, sys

U_SHOT, U_TEXT, U_POST = (str(uuid.uuid4()).upper() for _ in range(3))

def output(uuid_, name):
    return {"Value": {"Type": "ActionOutput", "OutputUUID": uuid_, "OutputName": name}, "WFSerializationType": "WFTextTokenAttachment"}

def text_with(uuid_, name):
    return {"Value": {"string": "￼", "attachmentsByRange": {"{0, 1}": {"Type": "ActionOutput", "OutputUUID": uuid_, "OutputName": name}}},
            "WFSerializationType": "WFTextTokenString"}

actions = [
    {"WFWorkflowActionIdentifier": "is.workflow.actions.takescreenshot",
     "WFWorkflowActionParameters": {"UUID": U_SHOT}},
    {"WFWorkflowActionIdentifier": "is.workflow.actions.extracttextfromimage",
     "WFWorkflowActionParameters": {"UUID": U_TEXT, "WFImage": output(U_SHOT, "Screenshot")}},
    {"WFWorkflowActionIdentifier": "is.workflow.actions.downloadurl",
     "WFWorkflowActionParameters": {"UUID": U_POST, "WFURL": "", "WFHTTPMethod": "POST", "ShowHeaders": False,
                                    "WFHTTPBodyType": "File", "WFRequestVariable": output(U_TEXT, "Text from Image")}},
    {"WFWorkflowActionIdentifier": "is.workflow.actions.notification",
     "WFWorkflowActionParameters": {"WFNotificationActionTitle": "Nightspend", "WFNotificationActionSound": False,
                                    "WFNotificationActionBody": text_with(U_POST, "Contents of URL")}},
]

shortcut = {
    "WFWorkflowMinimumClientVersion": 900,
    "WFWorkflowMinimumClientVersionString": "900",
    "WFWorkflowClientVersion": "2607.0.2",
    "WFWorkflowIcon": {"WFWorkflowIconStartColor": 2071128575, "WFWorkflowIconGlyphNumber": 59511},
    "WFWorkflowTypes": [],
    "WFQuickActionSurfaces": [],
    "WFWorkflowInputContentItemClasses": [],
    "WFWorkflowHasShortcutInputVariables": False,
    "WFWorkflowHasOutputFallback": False,
    "WFWorkflowOutputContentItemClasses": [],
    "WFWorkflowImportQuestions": [{
        "ActionIndex": 2, "Category": "Parameter", "ParameterKey": "WFURL",
        "DefaultValue": "https://nightspend.vercel.app/api/capturas?token=",
        "Text": "Pegá tu dirección personal de Nightspend (Ajustes → Atajo del iPhone → Generar mi dirección).",
    }],
    "WFWorkflowActions": actions,
}
with open(sys.argv[1], "wb") as f:
    plistlib.dump(shortcut, f, fmt=plistlib.FMT_BINARY)
