import { mustExist } from "@oliversalzburg/js-utils/data/nil.js";
import type { Automation, FrameContext } from "./Engine.js";
import {
	BulkPurchaseHelper,
	type ConcreteBuild,
} from "./helper/BulkPurchaseHelper.js";
import type { KittenScientists } from "./KittenScientists.js";
import {
	type SpaceBuildingSetting,
	SpaceSettings,
} from "./settings/SpaceSettings.js";
import { cl } from "./tools/Log.js";
import type { Mission, SpaceBuilding } from "./types/index.js";
import type { UnsafeSpaceBuilding, UnsafeSpaceProgram } from "./types/space.js";
import type { WorkshopManager } from "./WorkshopManager.js";

export class SpaceManager implements Automation {
	private readonly _host: KittenScientists;
	readonly settings: SpaceSettings;
	private readonly _bulkManager: BulkPurchaseHelper;
	private readonly _workshopManager: WorkshopManager;

	constructor(
		host: KittenScientists,
		workshopManager: WorkshopManager,
		settings = new SpaceSettings(),
	) {
		this._host = host;
		this.settings = settings;

		this._workshopManager = workshopManager;
		this._bulkManager = new BulkPurchaseHelper(
			this._host,
			this._workshopManager,
		);
	}

	tick(context: FrameContext) {
		if (!this.settings.enabled) {
			return;
		}

		this._bulkManager.resetPriceCache();
		this.autoBuild(context);

		if (this.settings.unlockMissions.enabled) {
			this.autoUnlock(context);
		}
	}

	/**
	 * Try to build as many of the passed buildings as possible.
	 * Usually, this is called at each iteration of the automation engine to
	 * handle the building of items on the Space tab.
	 *
	 * @param builds The buildings to build.
	 */
	autoBuild(
		context: FrameContext,
		builds: Partial<Record<SpaceBuilding, SpaceBuildingSetting>> = this.settings
			.buildings,
	) {
		// Get the current metadata for all the referenced buildings.
		const buildOrders: Partial<Record<SpaceBuilding, SpaceBuildingSetting>> =
			{};
		const metaData: Partial<
			Record<SpaceBuilding, Required<UnsafeSpaceBuilding>>
		> = {};
		for (const build of Object.values(builds)) {
			if (build.enabled === false) {
				continue;
			}

			const buildMetaData = this._host.game.space.getBuilding(build.building);

			// If the max allowed buildings have already been built, there is no need to request more.
			if (-1 < build.max && build.max <= buildMetaData.val) {
				continue;
			}

			metaData[build.building] = buildMetaData;
			buildOrders[build.building] = build;
		}

		const builder = (build: ConcreteBuild) => {
			this.build(build.id as SpaceBuilding, build.count);
		};
		const sectionTrigger = this.settings.trigger;
		context.purchaseOrders.push({
			builder,
			builds: buildOrders,
			metaData,
			sectionTrigger,
		});
	}

	autoUnlock(_context: FrameContext) {
		if (!this._host.game.tabs[6].visible) {
			return;
		}

		const missions = this._host.game.space.meta[0].meta as Array<
			Required<UnsafeSpaceProgram>
		>;
		missionLoop: for (let i = 0; i < missions.length; i++) {
			// If the mission is already purchased or not available yet, continue with the next one.
			if (
				0 < missions[i].val ||
				!missions[i].unlocked ||
				!this.settings.unlockMissions.missions[missions[i].name as Mission]
					.enabled
			) {
				continue;
			}

			const button =
				this._host.game.time.queue.getQueueElementControllerAndModel({
					name: missions[i].name,
					type: "spaceMission",
				});

			const prices = mustExist(button.model.prices);
			for (const resource of prices) {
				// If we can't afford this resource price, continue with the next mission.
				if (
					this._workshopManager.getValueAvailable(resource.name) < resource.val
				) {
					continue missionLoop;
				}
			}

			// Start mission.
			button.controller.buyItem(button.model);

			if (i === 7 || i === 12) {
				this._host.engine.iactivity(
					"spaceMission",
					"act.spaceMission.mission",
					[missions[i].label],
				);
			} else {
				this._host.engine.iactivity("spaceMission", "act.spaceMission", [
					missions[i].label,
				]);
			}
		}
	}

	build(name: SpaceBuilding, amount: number): number {
		let amountConstructed = 0;
		let label: string;
		const button = this._host.game.time.queue.getQueueElementControllerAndModel(
			{
				name,
				type: "spaceBuilding",
			},
		);

		const itemMetaRaw = game.getUnlockByName(name, "spaceBuilding");
		label = itemMetaRaw.label;

		const controller = button.controller;
		const model = button.model;
		amountConstructed = this._bulkManager.construct(model, controller, amount);

		if (amount !== amountConstructed) {
			console.warn(
				...cl(
					`${label} Amount ordered: ${amount} Amount Constructed: ${amountConstructed}`,
				),
			);
			// Bail out to not flood the log with garbage.
			if (amountConstructed === 0) {
				return 0;
			}
		}
		this._host.engine.storeForSummary("build.space", amountConstructed, label);

		if (amountConstructed === 1) {
			this._host.engine.iactivity("build.space", "act.build", [label]);
		} else {
			this._host.engine.iactivity("build.space", "act.builds", [
				label,
				this._host.renderAbsolute(amountConstructed),
			]);
		}

		return amountConstructed;
	}
}
