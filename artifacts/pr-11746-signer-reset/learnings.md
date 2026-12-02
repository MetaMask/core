# Learning

Retiring an authenticated venue stream invalidates two replay paths: the provider and any multi-venue aggregate. Test both empty and populated venue snapshots, then let a healthy venue emit before the retired venue sends a fresh snapshot. Do not manufacture an empty order list as an invalidation signal.
