#!/usr/bin/env python3
"""Generate PersonalBrowser.xcodeproj from the source tree.

Keeps the project file deterministic: every object ID is derived from a name,
so regenerating after adding files produces a clean diff instead of churn.
Run from the project folder:  python3 tools/gen_project.py

Targets:
  PersonalBrowser        SwiftUI app
  ShareExtension         share/open/playlist action, embedded in the app
"""

from __future__ import annotations

import hashlib
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APP = "PersonalBrowser"
PROJECT = "PersonalBrowser.xcodeproj"
PRODUCT = "PersonalBrowser.app"
BUNDLE_ID = "com.example.personalbrowser"

EXTENSION = "ShareExtension"
EXTENSION_PRODUCT = "ShareExtension.appex"
EXTENSION_BUNDLE_ID = BUNDLE_ID + ".ShareExtension"

SOURCE_ROOT = os.path.join(ROOT, APP)
EXTENSION_ROOT = os.path.join(ROOT, EXTENSION)
INFO_PLIST = f"{APP}/Resources/Info.plist"
EXTENSION_INFO = f"{EXTENSION}/Info.plist"
RESOURCE_FOLDERS = [
    (f"{APP}/Resources/js", "js"),
    (f"{APP}/Resources/rules", "rules"),
]
ASSET_CATALOG = f"{APP}/Resources/Assets.xcassets"


def oid(name: str) -> str:
    digest = hashlib.md5(name.encode("utf-8")).hexdigest().upper()
    return digest[:24]


def collect_swift_files(root: str) -> list[str]:
    found = []
    for base, _dirs, files in os.walk(root):
        for name in sorted(files):
            if name.endswith(".swift"):
                rel = os.path.relpath(os.path.join(base, name), ROOT).replace("\\", "/")
                found.append(rel)
    return sorted(found)


def build() -> str:
    swift_files = collect_swift_files(SOURCE_ROOT)
    extension_files = collect_swift_files(EXTENSION_ROOT)
    if not swift_files:
        sys.exit("no Swift sources found")

    objects: list[tuple[str, str, str]] = []

    def add(section: str, obj_id: str, body: str) -> None:
        objects.append((section, obj_id, body))

    products_group = oid("group:Products")
    main_group = oid("group:Main")
    sources_group = oid("group:Sources")
    resources_group = oid("group:Resources")
    extension_group = oid("group:Extension")
    target_id = oid("target:PersonalBrowser")
    project_id = oid("project:PersonalBrowser")
    sources_phase = oid("phase:Sources")
    frameworks_phase = oid("phase:Frameworks")
    resources_phase = oid("phase:Resources")
    embed_phase = oid("phase:EmbedExtensions")
    product_ref = oid("product:PersonalBrowser.app")
    project_config_list = oid("cfglist:project")
    target_config_list = oid("cfglist:target")

    extension_target = oid("target:ShareExtension")
    extension_product_ref = oid("product:ShareExtension.appex")
    extension_config_list = oid("cfglist:extension")
    extension_sources_phase = oid("phase:ExtensionSources")
    extension_frameworks_phase = oid("phase:ExtensionFrameworks")
    extension_resources_phase = oid("phase:ExtensionResources")
    extension_dependency = oid("dependency:ShareExtension")
    extension_proxy = oid("proxy:ShareExtension")

    # ---------------------------------------------------------------- sources
    source_build_ids: list[str] = []
    for path in swift_files:
        file_id = oid("file:" + path)
        build_id = oid("build:" + path)
        add("PBXFileReference", file_id,
            f'\t\t{file_id} = {{isa = PBXFileReference; lastKnownFileType = sourcecode.swift; '
            f'path = "{path}"; sourceTree = SOURCE_ROOT; }};')
        add("PBXBuildFile", build_id,
            f'\t\t{build_id} = {{isa = PBXBuildFile; fileRef = {file_id}; }};')
        source_build_ids.append(build_id)

    extension_build_ids: list[str] = []
    for path in extension_files:
        file_id = oid("file:" + path)
        build_id = oid("build:" + path)
        add("PBXFileReference", file_id,
            f'\t\t{file_id} = {{isa = PBXFileReference; lastKnownFileType = sourcecode.swift; '
            f'path = "{path}"; sourceTree = SOURCE_ROOT; }};')
        add("PBXBuildFile", build_id,
            f'\t\t{build_id} = {{isa = PBXBuildFile; fileRef = {file_id}; }};')
        extension_build_ids.append(build_id)

    # -------------------------------------------------------------- resources
    info_ref = oid("file:" + INFO_PLIST)
    add("PBXFileReference", info_ref,
        f'\t\t{info_ref} = {{isa = PBXFileReference; lastKnownFileType = text.plist.xml; '
        f'path = "{INFO_PLIST}"; sourceTree = SOURCE_ROOT; }};')

    extension_info_ref = oid("file:" + EXTENSION_INFO)
    add("PBXFileReference", extension_info_ref,
        f'\t\t{extension_info_ref} = {{isa = PBXFileReference; lastKnownFileType = text.plist.xml; '
        f'path = "{EXTENSION_INFO}"; sourceTree = SOURCE_ROOT; }};')

    resource_build_ids: list[str] = []

    asset_ref = oid("file:" + ASSET_CATALOG)
    asset_build = oid("build:" + ASSET_CATALOG)
    add("PBXFileReference", asset_ref,
        f'\t\t{asset_ref} = {{isa = PBXFileReference; lastKnownFileType = folder.assetcatalog; '
        f'path = "{ASSET_CATALOG}"; sourceTree = SOURCE_ROOT; }};')
    add("PBXBuildFile", asset_build,
        f'\t\t{asset_build} = {{isa = PBXBuildFile; fileRef = {asset_ref}; }};')
    resource_build_ids.append(asset_build)

    folder_ref_ids: list[str] = []
    for folder_path, short_name in RESOURCE_FOLDERS:
        folder_id = oid("file:" + folder_path)
        build_id = oid("build:" + folder_path)
        add("PBXFileReference", folder_id,
            f'\t\t{folder_id} = {{isa = PBXFileReference; lastKnownFileType = folder; '
            f'name = {short_name}; path = "{folder_path}"; sourceTree = SOURCE_ROOT; }};')
        add("PBXBuildFile", build_id,
            f'\t\t{build_id} = {{isa = PBXBuildFile; fileRef = {folder_id}; }};')
        folder_ref_ids.append(folder_id)
        resource_build_ids.append(build_id)

    add("PBXFileReference", product_ref,
        f'\t\t{product_ref} = {{isa = PBXFileReference; explicitFileType = wrapper.application; '
        f'includeInIndex = 0; path = {PRODUCT}; sourceTree = BUILT_PRODUCTS_DIR; }};')

    add("PBXFileReference", extension_product_ref,
        f'\t\t{extension_product_ref} = {{isa = PBXFileReference; explicitFileType = "wrapper.app-extension"; '
        f'includeInIndex = 0; path = {EXTENSION_PRODUCT}; sourceTree = BUILT_PRODUCTS_DIR; }};')

    # ----------------------------------------------------------------- groups
    source_children = "".join(f"\t\t\t\t{oid('file:' + path)},\n" for path in swift_files)
    extension_children = "".join(f"\t\t\t\t{oid('file:' + path)},\n" for path in extension_files)
    extension_children += f"\t\t\t\t{extension_info_ref},\n"
    resources_children = f"\t\t\t\t{asset_ref},\n" + "".join(f"\t\t\t\t{f},\n" for f in folder_ref_ids)

    add("PBXGroup", main_group,
        f'\t\t{main_group} = {{isa = PBXGroup; children = (\n'
        f'\t\t\t\t{sources_group},\n\t\t\t\t{resources_group},\n\t\t\t\t{extension_group},\n'
        f'\t\t\t\t{products_group},\n'
        f'\t\t\t); sourceTree = "<group>"; }};')
    add("PBXGroup", sources_group,
        f'\t\t{sources_group} = {{isa = PBXGroup; children = (\n{source_children}'
        f'\t\t\t); name = Sources; sourceTree = "<group>"; }};')
    add("PBXGroup", resources_group,
        f'\t\t{resources_group} = {{isa = PBXGroup; children = (\n{resources_children}'
        f'\t\t\t); name = Resources; sourceTree = "<group>"; }};')
    add("PBXGroup", extension_group,
        f'\t\t{extension_group} = {{isa = PBXGroup; children = (\n{extension_children}'
        f'\t\t\t); name = ShareExtension; sourceTree = "<group>"; }};')
    add("PBXGroup", products_group,
        f'\t\t{products_group} = {{isa = PBXGroup; children = (\n'
        f'\t\t\t\t{product_ref},\n\t\t\t\t{extension_product_ref},\n'
        f'\t\t\t); name = Products; sourceTree = "<group>"; }};')

    # ---------------------------------------------------------------- phases
    def phase_body(phase_id: str, isa: str, ids: list[str]) -> str:
        listing = "".join(f"\t\t\t\t{i},\n" for i in ids)
        return (f'\t\t{phase_id} = {{isa = {isa}; buildActionMask = 2147483647; files = (\n'
                f'{listing}\t\t\t); runOnlyForDeploymentPostprocessing = 0; }};')

    add("PBXSourcesBuildPhase", sources_phase,
        phase_body(sources_phase, "PBXSourcesBuildPhase", source_build_ids))
    add("PBXFrameworksBuildPhase", frameworks_phase,
        phase_body(frameworks_phase, "PBXFrameworksBuildPhase", []))
    add("PBXResourcesBuildPhase", resources_phase,
        phase_body(resources_phase, "PBXResourcesBuildPhase", resource_build_ids))

    add("PBXSourcesBuildPhase", extension_sources_phase,
        phase_body(extension_sources_phase, "PBXSourcesBuildPhase", extension_build_ids))
    add("PBXFrameworksBuildPhase", extension_frameworks_phase,
        phase_body(extension_frameworks_phase, "PBXFrameworksBuildPhase", []))
    add("PBXResourcesBuildPhase", extension_resources_phase,
        phase_body(extension_resources_phase, "PBXResourcesBuildPhase", []))

    embed_build_id = oid("build:embed:ShareExtension")
    add("PBXBuildFile", embed_build_id,
        f'\t\t{embed_build_id} = {{isa = PBXBuildFile; fileRef = {extension_product_ref}; '
        f'settings = {{ATTRIBUTES = (CodeSignOnCopy, RemoveHeadersOnCopy, ); }}; }};')
    add("PBXCopyFilesBuildPhase", embed_phase,
        f'\t\t{embed_phase} = {{isa = PBXCopyFilesBuildPhase; buildActionMask = 2147483647; '
        f'dstPath = ""; dstSubfolderSpec = 13; files = (\n\t\t\t\t{embed_build_id},\n'
        f'\t\t\t); name = "Embed App Extensions"; runOnlyForDeploymentPostprocessing = 0; }};')

    # ------------------------------------------------------------- dependency
    add("PBXContainerItemProxy", extension_proxy,
        f'\t\t{extension_proxy} = {{isa = PBXContainerItemProxy; containerPortal = {project_id}; '
        f'proxyType = 1; remoteGlobalIDString = {extension_target}; remoteInfo = ShareExtension; }};')
    add("PBXTargetDependency", extension_dependency,
        f'\t\t{extension_dependency} = {{isa = PBXTargetDependency; target = {extension_target}; '
        f'targetProxy = {extension_proxy}; }};')

    # ---------------------------------------------------------------- targets
    add("PBXNativeTarget", target_id,
        f'\t\t{target_id} = {{isa = PBXNativeTarget; buildConfigurationList = {target_config_list}; '
        f'buildPhases = (\n\t\t\t\t{sources_phase},\n\t\t\t\t{frameworks_phase},\n\t\t\t\t{resources_phase},\n\t\t\t\t{embed_phase},\n'
        f'\t\t\t); buildRules = (); dependencies = (\n\t\t\t\t{extension_dependency},\n'
        f'\t\t\t); name = PersonalBrowser; productName = PersonalBrowser; '
        f'productReference = {product_ref}; productType = "com.apple.product-type.application"; }};')

    add("PBXNativeTarget", extension_target,
        f'\t\t{extension_target} = {{isa = PBXNativeTarget; buildConfigurationList = {extension_config_list}; '
        f'buildPhases = (\n\t\t\t\t{extension_sources_phase},\n\t\t\t\t{extension_frameworks_phase},\n\t\t\t\t{extension_resources_phase},\n'
        f'\t\t\t); buildRules = (); dependencies = (); name = ShareExtension; productName = ShareExtension; '
        f'productReference = {extension_product_ref}; productType = "com.apple.product-type.app-extension"; }};')

    add("PBXProject", project_id,
        f'\t\t{project_id} = {{isa = PBXProject; attributes = {{BuildIndependentTargetsInParallel = 1; '
        f'LastSwiftUpdateCheck = 1600; LastUpgradeCheck = 1600; TargetAttributes = {{'
        f'{target_id} = {{CreatedOnToolsVersion = 16.0; }}; '
        f'{extension_target} = {{CreatedOnToolsVersion = 16.0; }}; }}; }}; '
        f'buildConfigurationList = {project_config_list}; compatibilityVersion = "Xcode 14.0"; '
        f'developmentRegion = vi; hasScannedForEncodings = 0; knownRegions = (en, vi, Base); '
        f'mainGroup = {main_group}; productRefGroup = {products_group}; projectDirPath = ""; '
        f'projectRoot = ""; targets = (\n\t\t\t\t{target_id},\n\t\t\t\t{extension_target},\n\t\t\t); }};')

    # ---------------------------------------------------------------- configs
    common_project = """\t\t\t\tALWAYS_SEARCH_USER_PATHS = NO;
\t\t\t\tCLANG_ANALYZER_NONNULL = YES;
\t\t\t\tCLANG_ENABLE_MODULES = YES;
\t\t\t\tCLANG_ENABLE_OBJC_ARC = YES;
\t\t\t\tCLANG_WARN_BLOCK_CAPTURE_AUTORELEASING = YES;
\t\t\t\tCLANG_WARN_BOOL_CONVERSION = YES;
\t\t\t\tCLANG_WARN_COMMA = YES;
\t\t\t\tCLANG_WARN_CONSTANT_CONVERSION = YES;
\t\t\t\tCLANG_WARN_DIRECT_OBJC_ISA_USAGE = YES_ERROR;
\t\t\t\tCLANG_WARN_DOCUMENTATION_COMMENTS = YES;
\t\t\t\tCLANG_WARN_EMPTY_BODY = YES;
\t\t\t\tCLANG_WARN_ENUM_CONVERSION = YES;
\t\t\t\tCLANG_WARN_INFINITE_RECURSION = YES;
\t\t\t\tCLANG_WARN_INT_CONVERSION = YES;
\t\t\t\tCLANG_WARN_NON_LITERAL_NULL_CONVERSION = YES;
\t\t\t\tCLANG_WARN_OBJC_IMPLICIT_RETAIN_SELF = YES;
\t\t\t\tCLANG_WARN_OBJC_LITERAL_CONVERSION = YES;
\t\t\t\tCLANG_WARN_OBJC_ROOT_CLASS = YES_ERROR;
\t\t\t\tCLANG_WARN_QUOTED_INCLUDE_IN_FRAMEWORK_HEADER = YES;
\t\t\t\tCLANG_WARN_RANGE_LOOP_ANALYSIS = YES;
\t\t\t\tCLANG_WARN_STRICT_PROTOTYPES = YES;
\t\t\t\tCLANG_WARN_SUSPICIOUS_MOVE = YES;
\t\t\t\tCLANG_WARN_UNGUARDED_AVAILABILITY = YES_AGGRESSIVE;
\t\t\t\tCLANG_WARN_UNREACHABLE_CODE = YES;
\t\t\t\tCLANG_WARN__DUPLICATE_METHOD_MATCH = YES;
\t\t\t\tCOPY_PHASE_STRIP = NO;
\t\t\t\tENABLE_STRICT_OBJC_MSGSEND = YES;
\t\t\t\tGCC_C_LANGUAGE_STANDARD = gnu17;
\t\t\t\tGCC_NO_COMMON_BLOCKS = YES;
\t\t\t\tGCC_WARN_64_TO_32_BIT_CONVERSION = YES;
\t\t\t\tGCC_WARN_ABOUT_RETURN_TYPE = YES_ERROR;
\t\t\t\tGCC_WARN_UNDECLARED_SELECTOR = YES;
\t\t\t\tGCC_WARN_UNINITIALIZED_AUTOS = YES_AGGRESSIVE;
\t\t\t\tGCC_WARN_UNUSED_FUNCTION = YES;
\t\t\t\tGCC_WARN_UNUSED_VARIABLE = YES;
\t\t\t\tIPHONEOS_DEPLOYMENT_TARGET = 17.0;
\t\t\t\tLOCALIZATION_PREFERS_STRING_CATALOGS = NO;
\t\t\t\tMTL_FAST_MATH = YES;
\t\t\t\tSDKROOT = iphoneos;
\t\t\t\tSWIFT_STRICT_CONCURRENCY = minimal;
\t\t\t\tSWIFT_VERSION = 5.0;
\t\t\t\tTARGETED_DEVICE_FAMILY = "1,2";
"""

    project_debug = common_project + """\t\t\t\tDEBUG_INFORMATION_FORMAT = dwarf;
\t\t\t\tENABLE_TESTABILITY = YES;
\t\t\t\tGCC_DYNAMIC_NO_PIC = NO;
\t\t\t\tGCC_OPTIMIZATION_LEVEL = 0;
\t\t\t\tGCC_PREPROCESSOR_DEFINITIONS = (
\t\t\t\t\t"DEBUG=1",
\t\t\t\t\t"$(inherited)",
\t\t\t\t);
\t\t\t\tMTL_ENABLE_DEBUG_INFO = INCLUDE_SOURCE;
\t\t\t\tONLY_ACTIVE_ARCH = YES;
\t\t\t\tSWIFT_ACTIVE_COMPILATION_CONDITIONS = DEBUG;
\t\t\t\tSWIFT_OPTIMIZATION_LEVEL = "-Onone";
"""

    project_release = common_project + """\t\t\t\tDEBUG_INFORMATION_FORMAT = "dwarf-with-dsym";
\t\t\t\tENABLE_NS_ASSERTIONS = NO;
\t\t\t\tSWIFT_COMPILATION_MODE = wholemodule;
\t\t\t\tSWIFT_OPTIMIZATION_LEVEL = "-O";
\t\t\t\tVALIDATE_PRODUCT = YES;
"""

    target_common = f"""\t\t\t\tASSETCATALOG_COMPILER_APPICON_NAME = AppIcon;
\t\t\t\tASSETCATALOG_COMPILER_GLOBAL_ACCENT_COLOR_NAME = AccentColor;
\t\t\t\tCODE_SIGN_STYLE = Automatic;
\t\t\t\tCURRENT_PROJECT_VERSION = 1;
\t\t\t\tENABLE_PREVIEWS = YES;
\t\t\t\tGENERATE_INFOPLIST_FILE = NO;
\t\t\t\tINFOPLIST_FILE = "{INFO_PLIST}";
\t\t\t\tLD_RUNPATH_SEARCH_PATHS = (
\t\t\t\t\t"$(inherited)",
\t\t\t\t\t"@executable_path/Frameworks",
\t\t\t\t);
\t\t\t\tMARKETING_VERSION = 1.0;
\t\t\t\tPRODUCT_BUNDLE_IDENTIFIER = {BUNDLE_ID};
\t\t\t\tPRODUCT_NAME = "$(TARGET_NAME)";
\t\t\t\tSUPPORTED_PLATFORMS = "iphoneos iphonesimulator";
\t\t\t\tSUPPORTS_MACCATALYST = NO;
\t\t\t\tSUPPORTS_MAC_DESIGNED_FOR_IPHONE_IPAD = NO;
\t\t\t\tSWIFT_EMIT_LOC_STRINGS = NO;
\t\t\t\tSWIFT_VERSION = 5.0;
\t\t\t\tTARGETED_DEVICE_FAMILY = "1,2";
"""

    extension_common = f"""\t\t\t\tAPPLICATION_EXTENSION_API_ONLY = YES;
\t\t\t\tCODE_SIGN_STYLE = Automatic;
\t\t\t\tCURRENT_PROJECT_VERSION = 1;
\t\t\t\tGENERATE_INFOPLIST_FILE = NO;
\t\t\t\tINFOPLIST_FILE = "{EXTENSION_INFO}";
\t\t\t\tIPHONEOS_DEPLOYMENT_TARGET = 17.0;
\t\t\t\tLD_RUNPATH_SEARCH_PATHS = (
\t\t\t\t\t"$(inherited)",
\t\t\t\t\t"@executable_path/Frameworks",
\t\t\t\t\t"@executable_path/../../Frameworks",
\t\t\t\t);
\t\t\t\tMARKETING_VERSION = 1.0;
\t\t\t\tPRODUCT_BUNDLE_IDENTIFIER = {EXTENSION_BUNDLE_ID};
\t\t\t\tPRODUCT_NAME = "$(TARGET_NAME)";
\t\t\t\tSKIP_INSTALL = YES;
\t\t\t\tSUPPORTED_PLATFORMS = "iphoneos iphonesimulator";
\t\t\t\tSWIFT_VERSION = 5.0;
\t\t\t\tTARGETED_DEVICE_FAMILY = "1,2";
"""

    config_entries = [
        (oid("cfg:project:Debug"), "Debug", project_debug),
        (oid("cfg:project:Release"), "Release", project_release),
        (oid("cfg:target:Debug"), "Debug", target_common),
        (oid("cfg:target:Release"), "Release", target_common),
        (oid("cfg:extension:Debug"), "Debug", extension_common),
        (oid("cfg:extension:Release"), "Release", extension_common),
    ]
    for cid, name, settings in config_entries:
        add("XCBuildConfiguration", cid,
            f'\t\t{cid} = {{isa = XCBuildConfiguration; buildSettings = {{\n{settings}'
            f'\t\t\t}}; name = {name}; }};')

    add("XCConfigurationList", project_config_list,
        f'\t\t{project_config_list} = {{isa = XCConfigurationList; buildConfigurations = (\n'
        f'\t\t\t\t{oid("cfg:project:Debug")},\n\t\t\t\t{oid("cfg:project:Release")},\n'
        f'\t\t\t); defaultConfigurationIsVisible = 0; defaultConfigurationName = Release; }};')
    add("XCConfigurationList", target_config_list,
        f'\t\t{target_config_list} = {{isa = XCConfigurationList; buildConfigurations = (\n'
        f'\t\t\t\t{oid("cfg:target:Debug")},\n\t\t\t\t{oid("cfg:target:Release")},\n'
        f'\t\t\t); defaultConfigurationIsVisible = 0; defaultConfigurationName = Release; }};')
    add("XCConfigurationList", extension_config_list,
        f'\t\t{extension_config_list} = {{isa = XCConfigurationList; buildConfigurations = (\n'
        f'\t\t\t\t{oid("cfg:extension:Debug")},\n\t\t\t\t{oid("cfg:extension:Release")},\n'
        f'\t\t\t); defaultConfigurationIsVisible = 0; defaultConfigurationName = Release; }};')

    ids = [o for _s, o, _b in objects]
    duplicate_ids = {i for i in ids if ids.count(i) > 1}
    if duplicate_ids:
        sys.exit(f"duplicate object IDs: {duplicate_ids}")

    sections: dict[str, list[str]] = {}
    for section, _obj_id, body in objects:
        sections.setdefault(section, []).append(body)

    ordered = [
        "PBXBuildFile",
        "PBXContainerItemProxy",
        "PBXCopyFilesBuildPhase",
        "PBXFileReference",
        "PBXFrameworksBuildPhase",
        "PBXGroup",
        "PBXNativeTarget",
        "PBXProject",
        "PBXResourcesBuildPhase",
        "PBXSourcesBuildPhase",
        "PBXTargetDependency",
        "XCBuildConfiguration",
        "XCConfigurationList",
    ]

    lines = ["// !$*UTF8*$!", "{", "\tarchiveVersion = 1;", "\tclasses = {", "\t};",
             "\tobjectVersion = 56;", "\tobjects = {"]
    for section in ordered:
        entries = sections.get(section, [])
        if not entries:
            continue
        lines.append("")
        lines.append(f"/* Begin {section} section */")
        lines.extend(entries)
        lines.append(f"/* End {section} section */")
    lines.append("\t};")
    lines.append(f"\trootObject = {project_id};")
    lines.append("}")
    lines.append("")

    return "\n".join(lines)


SCHEME = """<?xml version="1.0" encoding="UTF-8"?>
<Scheme LastUpgradeVersion = "1600" version = "1.7">
   <BuildAction parallelizeBuildables = "YES" buildImplicitDependencies = "YES">
      <BuildActionEntries>
         <BuildActionEntry buildForTesting = "YES" buildForRunning = "YES" buildForProfiling = "YES" buildForArchiving = "YES" buildForAnalyzing = "YES">
            <BuildableReference
               BuildableIdentifier = "primary"
               BlueprintIdentifier = "{target}"
               BuildableName = "PersonalBrowser.app"
               BlueprintName = "PersonalBrowser"
               ReferencedContainer = "container:PersonalBrowser.xcodeproj">
            </BuildableReference>
         </BuildActionEntry>
      </BuildActionEntries>
   </BuildAction>
   <TestAction buildConfiguration = "Debug" selectedDebuggerIdentifier = "Xcode.DebuggerFoundation.Debugger.LLDB" selectedLauncherIdentifier = "Xcode.DebuggerFoundation.Launcher.LLDB" shouldUseLaunchSchemeArgsEnv = "YES">
      <Testables>
      </Testables>
   </TestAction>
   <LaunchAction buildConfiguration = "Debug" selectedDebuggerIdentifier = "Xcode.DebuggerFoundation.Debugger.LLDB" selectedLauncherIdentifier = "Xcode.DebuggerFoundation.Launcher.LLDB" launchStyle = "0" useCustomWorkingDirectory = "NO" ignoresPersistentStateOnLaunch = "NO" debugDocumentVersioning = "YES" debugServiceExtension = "internal" allowLocationSimulation = "YES">
      <BuildableProductRunnable runnableDebuggingMode = "0">
         <BuildableReference
            BuildableIdentifier = "primary"
            BlueprintIdentifier = "{target}"
            BuildableName = "PersonalBrowser.app"
            BlueprintName = "PersonalBrowser"
            ReferencedContainer = "container:PersonalBrowser.xcodeproj">
         </BuildableReference>
      </BuildableProductRunnable>
   </LaunchAction>
   <ProfileAction buildConfiguration = "Release" shouldUseLaunchSchemeArgsEnv = "YES" savedToolIdentifier = "" useCustomWorkingDirectory = "NO" debugDocumentVersioning = "YES">
      <BuildableProductRunnable runnableDebuggingMode = "0">
         <BuildableReference
            BuildableIdentifier = "primary"
            BlueprintIdentifier = "{target}"
            BuildableName = "PersonalBrowser.app"
            BlueprintName = "PersonalBrowser"
            ReferencedContainer = "container:PersonalBrowser.xcodeproj">
         </BuildableReference>
      </BuildableProductRunnable>
   </ProfileAction>
   <AnalyzeAction buildConfiguration = "Debug">
   </AnalyzeAction>
   <ArchiveAction buildConfiguration = "Release" revealArchiveInOrganizer = "YES">
   </ArchiveAction>
</Scheme>
"""

WORKSPACE = """<?xml version="1.0" encoding="UTF-8"?>
<Workspace
   version = "1.0">
   <FileRef
      location = "self:">
   </FileRef>
</Workspace>
"""


def main() -> None:
    project_dir = os.path.join(ROOT, PROJECT)
    os.makedirs(os.path.join(project_dir, "project.xcworkspace"), exist_ok=True)
    scheme_dir = os.path.join(project_dir, "xcshareddata", "xcschemes")
    os.makedirs(scheme_dir, exist_ok=True)

    with open(os.path.join(project_dir, "project.pbxproj"), "w",
              encoding="utf-8", newline="\n") as fh:
        fh.write(build())

    with open(os.path.join(scheme_dir, "PersonalBrowser.xcscheme"), "w",
              encoding="utf-8", newline="\n") as fh:
        fh.write(SCHEME.format(target=oid("target:PersonalBrowser")))

    with open(os.path.join(project_dir, "project.xcworkspace", "contents.xcworkspacedata"),
              "w", encoding="utf-8", newline="\n") as fh:
        fh.write(WORKSPACE)

    print(f"wrote {PROJECT}")
    print(f"  app swift files: {len(collect_swift_files(SOURCE_ROOT))}")
    print(f"  extension swift files: {len(collect_swift_files(EXTENSION_ROOT))}")


if __name__ == "__main__":
    main()
