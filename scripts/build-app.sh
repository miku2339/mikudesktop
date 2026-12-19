#!/bin/zsh
set -euo pipefail

# Usage: scripts/build-app.sh [--public] [--v4x-archive original.zip]
#   --public  Package only shared assets and, when specified, the approved V4X model.
#             Without it the build is for local use only and must not be redistributed.
#   --v4x-archive  With --public, bundle the verified Tda V4X archive in the free app.

public_build=false
v4x_archive=""
while (( $# > 0 )); do
  case "$1" in
    --public)
      public_build=true
      shift
      ;;
    --v4x-archive)
      if (( $# < 2 )) || [[ -z "$2" || "$2" == --* ]]; then
        echo "--v4x-archive requires the author-original ZIP path." >&2
        exit 2
      fi
      if [[ -n "$v4x_archive" ]]; then
        echo "--v4x-archive may only be supplied once." >&2
        exit 2
      fi
      v4x_archive="$2"
      shift 2
      ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done
if [[ -n "$v4x_archive" && "$public_build" != true ]]; then
  echo "--v4x-archive requires --public." >&2
  exit 2
fi

project_root="${0:A:h:h}"
workspace_root="${project_root:h}"
output_root="${MIKU_BUILD_OUTPUT_ROOT:-$workspace_root/outputs}"
output_app="$output_root/Miku Desktop.app"
if [[ -n "$v4x_archive" ]]; then
  output_zip="$output_root/MikuDesktop-macOS.zip"
elif [[ "$public_build" == true ]]; then
  output_zip="$output_root/Miku Desktop (Public).zip"
else
  output_zip="$output_root/Miku Desktop.zip"
fi
build_product="$project_root/.build/release/MikuDesktop"
wallpaper_source="$project_root/Wallpaper"
artifact_root="${MIKU_BUILD_ARTIFACT_ROOT:-$HOME/Library/Application Support/com.qimake.MikuDesktopBuild}"
artifact_app="$artifact_root/Miku Desktop.app"
staging_root="$(mktemp -d "${TMPDIR:-/tmp}/miku-desktop-app.XXXXXX")"
staging_app="$staging_root/Miku Desktop.app"
staging_zip="$staging_root/Miku Desktop.zip"
trap 'rm -rf "$staging_root"' EXIT

swift build -c release --package-path "$project_root"

mkdir -p "$staging_app/Contents/MacOS" "$staging_app/Contents/Resources/Wallpaper"
cp "$build_product" "$staging_app/Contents/MacOS/MikuDesktop"
cp "$project_root/Info.plist" "$staging_app/Contents/Info.plist"
cp "$project_root/Resources/AppIcon.icns" "$staging_app/Contents/Resources/AppIcon.icns"
cp "$project_root/LICENSE" "$staging_app/Contents/Resources/LICENSE"
cp "$project_root/THIRD_PARTY_NOTICES.md" "$staging_app/Contents/Resources/THIRD_PARTY_NOTICES.md"
ditto --norsrc "$project_root/Resources/Knowledge" "$staging_app/Contents/Resources/Knowledge"
ditto --norsrc "$wallpaper_source/companion" "$staging_app/Contents/Resources/Wallpaper/companion"
# Select shared assets explicitly. A developer checkout may contain private imports.
assets="$staging_app/Contents/Resources/Wallpaper/assets"
mkdir -p "$assets"
cp "$wallpaper_source/assets/miku.png" "$assets/"
ditto --norsrc "$wallpaper_source/assets/scenes" "$assets/scenes"
mkdir -p "$assets/props"
cp "$wallpaper_source/assets/props/"{handheld,hats,umbrellas}.glb "$assets/props/"
if [[ "$public_build" == true ]]; then
  unexpected="$(find "$staging_app" \( -type l -o -iname '*.pmd' -o -iname '*.pmx' -o -iname 'eyeM2.bmp' -o -iname 'tts-connection.json' -o -iname 'voice-training' \) -print -quit)"
  if [[ -n "$unexpected" ]]; then
    echo "Unexpected resource in public build: $unexpected" >&2
    exit 1
  fi
  if [[ -n "$v4x_archive" ]]; then
    python3 "$project_root/scripts/package-v4x-model.py" "$v4x_archive" "$assets/companion-model/tda-v4x"
  fi
else
  for model in tda tda-v4x; do
    if [[ -d "$wallpaper_source/assets/companion-model/$model" ]]; then
      ditto --norsrc "$wallpaper_source/assets/companion-model/$model" "$assets/companion-model/$model"
    fi
  done
fi
chmod 755 "$staging_app/Contents/MacOS/MikuDesktop"
xattr -cr "$staging_app"
codesign --force --deep --sign - "$staging_app"
codesign --verify --deep --strict "$staging_app"

ditto -c -k --norsrc --keepParent "$staging_app" "$staging_zip"
mkdir -p "$staging_root/verify"
ditto -x -k "$staging_zip" "$staging_root/verify"
codesign --verify --deep --strict "$staging_root/verify/Miku Desktop.app"
mkdir -p "${output_zip:h}"
rm -f "$output_zip"
cp "$staging_zip" "$output_zip"

# The local test copy always mirrors the last build.
rm -rf "$artifact_app" "$output_app"
mkdir -p "$artifact_root"
ditto --norsrc "$staging_app" "$artifact_app"
codesign --verify --deep --strict "$artifact_app"
ln -s "$artifact_app" "$output_app"

echo "$output_app"
echo "$output_zip"
