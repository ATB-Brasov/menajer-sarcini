{
  description = "ATBot development environment (Telegram bot + SvelteKit web UI)";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  };

  outputs =
    { nixpkgs, ... }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "x86_64-darwin"
        "aarch64-darwin"
      ];
      forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
    in
    {
      devShells = forAllSystems (
        pkgs: {
          default = pkgs.mkShell {
            packages = with pkgs; [
              # Python (deps managed by uv, including the runtime interpreter)
              uv

              # Linters / LSP
              ruff
              ty

              # Web UI
              nodejs
              pnpm

              git
            ];

            shellHook = ''
              echo "ATBot dev shell — uv $(uv --version | cut -d' ' -f2), node $(node --version), pnpm $(pnpm --version)"
            '';
          };
        }
      );
    };
}
